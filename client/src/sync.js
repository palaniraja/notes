import { newVault, unlock, seal } from "./crypto.js";
import { readEnvelope, migrateRoutes } from "./sync-routing.js";

export class Sync {
  constructor(db, status) {
    this.db = db;
    this.status = status;
    this.key = null;
    this.busy = false;
    this.delay = 15000;
    this.nextAttempt = 0;
    this.retryPending = false;
    this.idleDelay = 15000;
    this.nextRemote = 0;
  }

  async request(path, method = "GET", body) {
    const operation = `${method} /v1/${path.split("?")[0]}`;
    let response;
    try {
      response = await fetch(`${this.url}/v1/${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
        signal: AbortSignal.timeout(45000),
        credentials: "omit",
        redirect: "error",
      });
      if (response.ok) return await response.json();
    } catch (cause) {
      throw new Error(
        `${operation}: ${cause.name === "TimeoutError" ? "timed out after 45 seconds" : `request or response failed (${cause.name})`}.`,
        { cause },
      );
    }

    throw Error(`${operation}: sync server returned ${response.status}.`);
  }

  async connect(url, token, passphrase) {
    if (this.busy)
      throw Error("Wait for the current sync before changing its connection.");
    this.key = null;
    const parsed = new URL(url);
    if (
      parsed.protocol !== "https:" &&
      !(
        parsed.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(parsed.hostname)
      )
    )
      throw Error("Sync requires HTTPS (except localhost development).");
    if (parsed.username || parsed.password || parsed.search || parsed.hash)
      throw Error("Use a server URL without credentials, query or fragment.");
    this.url = parsed.href.replace(/\/$/, "");
    this.token = token;
    if (!token || token.length < 32)
      throw Error("Server token must have at least 32 characters.");
    this.busy = true;
    let config;
    try {
      const result = await this.request("vault");
      config = result.config;
      if (!config) {
        const created = await newVault(passphrase);
        const response = await this.request("vault", "PUT", created.config);
        config = response.config;
      }
      const key = await unlock(passphrase, config);
      const old = await this.db("setting", { key: "vault" });
      if (old && old.id !== config.id)
        throw Error(
          "This device belongs to a different vault. Export notes and use a separate browser profile for a different vault.",
        );
      await this.db("setting", { key: "vault", value: config });
      await this.db("setting", {
        key: "connection",
        value: { url: this.url, token },
      });
      this.config = config;
      this.key = key;
      this.delay = 15000;
      this.nextAttempt = 0;
      this.retryPending = false;
    } catch (error) {
      this.key = null;
      throw error;
    } finally {
      this.busy = false;
    }
  }

  async offlineUnlock(passphrase) {
    if (this.busy) throw Error("Wait for the current sync before unlocking.");

    this.busy = true;
    this.key = null;
    try {
      const config = await this.db("setting", { key: "vault" });
      const connection = await this.db("setting", { key: "connection" });
      if (!config || !connection)
        throw Error("Connect to the server once before unlocking offline.");

      const key = await unlock(passphrase, config);
      this.config = config;
      this.url = connection.url;
      this.token = connection.token;
      this.key = key;
    } finally {
      this.busy = false;
    }
  }

  async lock() {
    while (this.busy) await new Promise((resolve) => setTimeout(resolve, 50));

    this.key = null;
    await this.db("setting", { key: "passphrase", value: null });
    this.status("Sync locked · local notes available");
  }

  async run(
    beforeReceive,
    afterReceive,
    { remote = true, force = false } = {},
  ) {
    if (this.busy || !this.key || globalThis.navigator?.onLine === false)
      return;
    if (!force && Date.now() < this.nextAttempt) return;

    this.busy = true;

    try {
      await this.db("finalize");
      let changed = (await this.db("outbox")).length > 0;
      if (
        !remote &&
        !this.retryPending &&
        !changed &&
        Date.now() < this.nextRemote
      )
        return;

      this.status("Syncing…");
      await migrateRoutes(this);

      let more = true;

      while (more) {
        const cursor = (await this.db("setting", { key: "cursor" })) || "0";
        const page = await this.request(
          `records?after=${encodeURIComponent(cursor)}`,
        );
        if (
          !Array.isArray(page.entries) ||
          page.entries.length > 25 ||
          typeof page.cursor !== "string" ||
          !/^\d+$/.test(page.cursor) ||
          BigInt(page.cursor) < BigInt(cursor) ||
          typeof page.more !== "boolean" ||
          ((page.more || page.entries.length) &&
            BigInt(page.cursor) <= BigInt(cursor))
        )
          throw Error("Invalid sync page.");

        if (page.entries.length) changed = true;

        const entries = [];
        for (const envelope of page.entries) {
          const record = await readEnvelope(this, envelope);
          entries.push(record);
        }

        if (entries.length || page.cursor !== cursor)
          await beforeReceive(async () => {
            await this.db("finalize");
            await this.db("receive", {
              entries,
              envelopes: page.entries,
              cursor: page.cursor,
            });
            await afterReceive();
          });

        more = page.more;
        if (more && !entries.length)
          throw Error("Sync server made no cursor progress.");
      }
      await this.db("finalize");
      await this.push();

      const time = new Date().toISOString();
      await this.db("setting", { key: "lastSync", value: time });
      this.delay = 15000;
      this.idleDelay =
        changed || force
          ? 15000
          : this.idleDelay < 60000
            ? 60000
            : this.idleDelay < 120000
              ? 120000
              : 300000;
      this.nextRemote = Date.now() + this.idleDelay;
      this.nextAttempt = Date.now() + this.delay;
      this.retryPending = false;
      this.status(`Synced ${new Date(time).toLocaleTimeString()}`);
    } catch (error) {
      this.retryPending = true;
      this.delay = Math.min(this.delay * 2, 3600000);
      this.nextAttempt = Date.now() + this.delay;
      this.status(`Sync stopped: ${error.message}`);
      throw error;
    } finally {
      this.busy = false;
    }
  }

  async push() {
    for (;;) {
      const rows = await this.db("outbox");
      if (!rows.length) break;
      const envelopes = [];
      let bytes = 0;
      for (const row of rows) {
        let envelope = row.envelope
          ? JSON.parse(row.envelope)
          : await seal(
              this.key,
              this.config.id,
              row.id,
              "record",
              JSON.parse(row.body),
            );

        if (!row.envelope)
          envelope = JSON.parse(
            (await this.db("envelope", { id: row.id, envelope })).envelope,
          );

        const record = JSON.parse(row.body);
        envelope = {
          ...envelope,
          note: record.note,
          ...(record.deleted ? { deleted: true } : {}),
        };

        const size = JSON.stringify(envelope).length;
        if (envelopes.length && bytes + size > 24 * 1024 * 1024) break;
        bytes += size;
        envelopes.push(envelope);
      }

      const result = await this.request("records", "POST", {
        entries: envelopes,
      });
      if (
        JSON.stringify(result.ids) !==
        JSON.stringify(envelopes.map((item) => item.id))
      )
        throw Error("Invalid server acknowledgement.");

      await this.db("acknowledge", result.ids);
    }
  }
}
