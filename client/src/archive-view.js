import { createArchive, parseArchive, parseText } from "./archive.js";
import {
  openDoc,
  replaceText,
  setTrash,
  setPinned,
  snapshot,
} from "./model.js";
import { updateNoteTimes } from "./timestamps.js";

const $ = (id) => document.getElementById(id);

export function showLastBackup(updated) {
  const time = $("last-backup");

  if (updated) {
    time.dateTime = updated;
    time.title = `Archive export: ${new Date(updated).toLocaleString()}`;
    updateNoteTimes();
  } else {
    time.removeAttribute("datetime");
    time.textContent = "Never";
  }
}

export function installArchives({ db, flushSaves, refresh, exclusive, error }) {
  async function exportArchive() {
    if (
      !confirm(
        "Export plaintext notes, trash and merge history? Anyone with this ZIP can read them. It contains only data available on this device.",
      )
    )
      return;

    await flushSaves();
    $("archive-status").textContent = "Building local archive…";

    const data = await db("archive");
    const bytes = createArchive(data);
    const file = new File(
      [bytes],
      `sticky-${new Date().toISOString().slice(0, 10)}.zip`,
      { type: "application/zip" },
    );

    if (
      navigator.canShare?.({ files: [file] }) &&
      /Android|iPhone|iPad/.test(navigator.userAgent)
    ) {
      try {
        await navigator.share({ files: [file], title: "Sticky archive" });
      } catch (e) {
        if (e.name !== "AbortError") throw e;

        $("archive-status").textContent = "Export canceled.";
        return;
      }
    } else {
      const url = URL.createObjectURL(file),
        link = document.createElement("a");

      link.href = url;
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    const updated = new Date().toISOString();
    await db("setting", { key: "lastBackup", value: updated });
    showLastBackup(updated);

    $("archive-status").textContent =
      `Exported ${data.notes.length} local notes and ${data.versions.length} merge versions. Last sync: ${data.lastSync || "never"}; pending: ${data.pending}.`;
  }

  async function importFiles(files) {
    const notes = [];

    for (const file of files) {
      if (file.size > 256 * 1024 * 1024)
        throw Error("Import file exceeds 256 MB.");

      const bytes = new Uint8Array(await file.arrayBuffer());
      notes.push(
        ...(file.name.toLowerCase().endsWith(".zip")
          ? parseArchive(bytes)
          : [parseText(bytes)]),
      );

      if (notes.length > 25000)
        throw Error("Import at most 25,000 notes at once.");
    }

    if (
      !confirm(
        `Import ${notes.length} notes as new copies? Existing notes will not be overwritten.`,
      )
    )
      return;

    for (let i = 0; i < notes.length; i++) {
      const note = notes[i],
        next = openDoc();

      replaceText(next, note.text);
      if (note.trash) setTrash(next, true);
      if (note.pinned) setPinned(next, true);

      await db("importNote", {
        id: note.id,
        state: snapshot(next),
        versions: note.versions,
      });
      next.destroy();

      $("archive-status").textContent = `Imported ${i + 1}/${notes.length}`;
    }

    await refresh();
    $("import").value = "";
  }

  $("export").onclick = () => exportArchive().catch(error);

  $("import").onchange = (event) =>
    exclusive(() => importFiles([...event.target.files]));
}
