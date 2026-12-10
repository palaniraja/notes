import { showLastBackup } from "./archive-view.js";

const $ = (id) => document.getElementById(id);

export function installSettings({
  db,
  sync,
  runSync,
  flushSaves,
  status,
  error,
}) {
  $("settings").onclick = async () => {
    const connection = await db("setting", { key: "connection" });
    $("server-url").value = connection?.url || "";
    $("server-token").value = connection?.token || "";

    const stats = await db("stats"),
      storage = await navigator.storage.estimate();
    $("storage").textContent =
      `SQLite: ${(stats.bytes / 1048576).toFixed(1)} MB. Origin usage: ${((storage.usage || 0) / 1048576).toFixed(1)} MB. Persistent: ${await navigator.storage.persisted()}. Browser data can still be cleared; export backups.`;

    showLastBackup(await db("setting", { key: "lastBackup" }));
    $("settings-dialog").showModal();
  };

  $("show-shortcuts").onclick = () => $("shortcuts-dialog").showModal();

  $("persist").onclick = async () => {
    $("storage").textContent = (await navigator.storage.persist())
      ? "Persistent storage granted. Keep backups anyway."
      : "Persistence not granted. Sync and export regularly.";
  };

  $("connect").onclick = async () => {
    try {
      if (!navigator.onLine) await sync.offlineUnlock($("passphrase").value);
      else
        await sync.connect(
          $("server-url").value,
          $("server-token").value,
          $("passphrase").value,
        );

      await db("setting", { key: "passphrase", value: $("passphrase").value });
      $("passphrase").value = "";
      $("error").hidden = true;
      await runSync();
    } catch (e) {
      status(`Sync stopped: ${e.message}`);
      error(e);
    }
  };

  $("lock").onclick = async () => {
    try {
      await sync.lock();
      $("passphrase").value = "";
    } catch (failure) {
      error(failure);
    }
  };

  $("republish").onclick = async () => {
    try {
      if (!sync.key || sync.busy)
        throw Error(
          "Unlock sync and wait for the current sync to finish first.",
        );

      if (
        !confirm(
          "Server recovery: republish every local causal record and restart download from zero? Repeat on every surviving device after a server restore. Export first.",
        )
      )
        return;

      await flushSaves();
      await db("republish");
      await runSync();
    } catch (failure) {
      error(failure);
    }
  };

  $("sync").onclick = () => {
    if (!sync.key) {
      $("settings").click();
      return;
    }

    runSync().catch(error);
  };

  $("sync-now").onclick = () => {
    if (!sync.key) {
      status($("server-url").value ? "Sync locked" : "Not configured");
      $("passphrase").focus();
      return;
    }

    runSync().catch(error);
  };
}
