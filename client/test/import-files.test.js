import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { importFiles } from "../import-files.js";
import { decrypt, unlock, seal } from "../src/crypto.js";
import { openDoc, textOf, validateRecord } from "../src/model.js";

async function fixture(t) {
  const root = fileURLToPath(new URL("../test-results/", import.meta.url));
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(`${root}import-`);
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("directory import encrypts txt/md content, skips other files and retries identical ciphertext", async (t) => {
  const directory = await fixture(t);
  await writeFile(`${directory}/a.txt`, "Title\nPrivate note 🙂");
  await writeFile(`${directory}/b.MD`, "Markdown\n# body");
  await writeFile(`${directory}/ignored.json`, "{}");
  await mkdir(`${directory}/nested`);
  await writeFile(`${directory}/nested/skip.txt`, "not imported");
  const passphrase = "a strong test import passphrase";
  let config,
    retry,
    invalidPage,
    failed = false;
  const envelopes = new Map();
  const server = createServer(async (request, response) => {
    assert.equal(request.headers.authorization, `Bearer ${"x".repeat(32)}`);
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/v1/routes") {
      response.end(JSON.stringify({ entries: [] }));
    } else if (request.url === "/v1/vault") {
      if (request.method === "PUT") config ||= body;
      response.end(JSON.stringify({ config: config || null }));
    } else if (request.method === "GET") {
      const after = Number(
        new URL(request.url, "http://localhost").searchParams.get("after"),
      );
      const entries = [...envelopes.values()].slice(after, after + 1);
      response.end(
        JSON.stringify(
          invalidPage || {
            entries,
            cursor: String(after + entries.length),
            more: after + entries.length < envelopes.size,
          },
        ),
      );
    } else {
      const [envelope] = body.entries;
      if (!failed) {
        failed = true;
        retry = envelope;
        response.writeHead(503);
        response.end("unavailable");
        return;
      }
      if (!envelopes.size) assert.deepEqual(envelope, retry);
      envelopes.set(envelope.id, envelope);
      response.end(JSON.stringify({ ids: [envelope.id] }));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  const options = {
    directory,
    url: `http://127.0.0.1:${server.address().port}`,
    token: "x".repeat(32),
    passphrase,
    log: () => {},
  };
  assert.equal(await importFiles(options), 2);
  const key = await unlock(passphrase, config);
  const texts = [];
  for (const envelope of envelopes.values()) {
    assert(!JSON.stringify(envelope).includes("Private note"));
    const record = await decrypt(key, config.id, "record", envelope);
    validateRecord(record);
    const doc = openDoc(record.state);
    texts.push(textOf(doc));
    doc.destroy();
  }
  assert.deepEqual(texts.sort(), [
    "Markdown\n# body",
    "Title\nPrivate note 🙂",
  ]);
  await assert.rejects(
    importFiles({ ...options, passphrase: "incorrect test import passphrase" }),
    /Import stopped after 0/,
  );
  assert.equal(envelopes.size, 2);
  assert.equal(await importFiles(options), 0);
  assert.equal(envelopes.size, 2);
  await writeFile(`${directory}/a.txt`, "Title\nUpdated body");
  assert.equal(await importFiles(options), 1);
  assert.equal(envelopes.size, 3);
  const records = [];
  for (const envelope of envelopes.values())
    records.push(await decrypt(key, config.id, "record", envelope));
  const original = records[0],
    update = records[2];
  assert.equal(update.note, original.note);
  assert.deepEqual(update.parents, [original.id]);
  const doc = openDoc(update.state);
  assert.equal(textOf(doc), "Title\nUpdated body");
  doc.destroy();
  assert.equal(await importFiles(options), 0);
  await writeFile(`${directory}/duplicate.txt`, "Title\nDifferent content");
  await assert.rejects(
    importFiles(options),
    /Multiple source files have title/,
  );
  assert.equal(envelopes.size, 3);
  await rm(`${directory}/duplicate.txt`);
  const ambiguous = {
    ...original,
    id: crypto.randomUUID(),
    note: crypto.randomUUID(),
    parents: [],
  };
  envelopes.set(
    ambiguous.id,
    await seal(key, config.id, ambiguous.id, "record", ambiguous),
  );
  await assert.rejects(
    importFiles(options),
    /Multiple server notes have title/,
  );
  assert.equal(envelopes.size, 4);
  envelopes.delete(ambiguous.id);
  invalidPage = { entries: [], cursor: "0", more: true };
  await assert.rejects(importFiles(options), /Invalid sync page/);
  invalidPage = undefined;
  for (const [invalid, message] of [
    [{ ...original, id: crypto.randomUUID() }, /identity mismatch/],
    [{ ...original, parents: [crypto.randomUUID()] }, /causal parent/],
    [{ ...original, v: 2 }, /Invalid sync record/],
  ]) {
    envelopes.set(
      original.id,
      await seal(key, config.id, original.id, "record", invalid),
    );
    await assert.rejects(importFiles(options), message);
    assert.equal(envelopes.size, 3);
  }
});

test("invalid UTF-8 is rejected before any network request", async (t) => {
  const directory = await fixture(t);
  await writeFile(`${directory}/invalid.txt`, new Uint8Array([255]));
  await assert.rejects(
    importFiles({
      directory,
      url: "http://127.0.0.1:1",
      token: "x".repeat(32),
      passphrase: "a strong test import passphrase",
      log: () => {},
    }),
    /Cannot import "invalid.txt"/,
  );
});
