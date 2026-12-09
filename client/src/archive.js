import { zipSync, unzipSync, strToU8 } from "fflate";
import { uuid, MAX_TEXT } from "./model.js";
const MAX_ARCHIVE = 256 * 1024 * 1024;
const MAX_FILES = 100000;
const decode = (bytes) =>
  new TextDecoder("utf-8", { fatal: true }).decode(bytes);
const safe = (path) =>
  typeof path === "string" &&
  path.length < 500 &&
  !path.startsWith("/") &&
  !path.includes("\\") &&
  !path.split("/").some((part) => part === ".." || part === ".") &&
  !/[\x00-\x1f]/.test(path);
const name = (title) =>
  title.replace(/[^\p{L}\p{N} _-]/gu, "_").slice(0, 70) || "Untitled";
export function createArchive(data) {
  if (
    data.notes.length > 25000 ||
    data.notes.length + data.versions.length + 1 > MAX_FILES
  )
    throw Error("Archive exceeds the supported note or file count.");
  const files = Object.create(null);
  const notes = data.notes.map((note) => {
    const path = `${note.trash ? "trash" : "notes"}/${note.id}-${name(note.title)}.txt`;
    files[path] = strToU8(note.text);
    return { ...note, text: undefined, file: path };
  });
  const versions = data.versions.map((version, i) => {
    const path = `history/${version.note}/${i}.txt`;
    files[path] = strToU8(version.text);
    return { ...version, text: undefined, file: path };
  });
  files["manifest.json"] = strToU8(
    JSON.stringify(
      {
        format: "sticky-archive",
        v: 1,
        exported: new Date().toISOString(),
        lastSync: data.lastSync,
        pending: data.pending,
        completeness:
          "Local snapshot only; unseen remote changes are not included.",
        notes,
        versions,
      },
      null,
      2,
    ),
  );
  const total = Object.values(files).reduce(
    (sum, bytes) => sum + bytes.length,
    0,
  );
  if (total > MAX_ARCHIVE)
    throw Error("Archive exceeds the 256 MB export limit.");
  return zipSync(files, { level: 1 });
}
export function parseArchive(bytes) {
  if (bytes.length > MAX_ARCHIVE) throw Error("Archive exceeds 256 MB.");
  let size = 0,
    count = 0;
  const files = unzipSync(bytes, {
    filter: (file) => {
      count++;
      size += file.originalSize;
      if (
        !safe(file.name) ||
        count > MAX_FILES ||
        !Number.isSafeInteger(file.originalSize) ||
        file.originalSize >
          (file.name === "manifest.json" ? 32 * 1024 * 1024 : MAX_TEXT) ||
        size > MAX_ARCHIVE
      )
        throw Error("Unsafe or oversized ZIP content.");
      return true;
    },
  });
  if (!files["manifest.json"])
    throw Error(
      "ZIP must contain a Sticky manifest. Import ordinary text files directly.",
    );
  const manifest = JSON.parse(decode(files["manifest.json"]));
  if (
    manifest.format !== "sticky-archive" ||
    manifest.v !== 1 ||
    !Array.isArray(manifest.notes) ||
    !Array.isArray(manifest.versions) ||
    manifest.notes.length > 25000 ||
    manifest.versions.length > MAX_FILES
  )
    throw Error("Unsupported archive manifest.");
  const seen = new Set();
  const text = (path) => {
    if (!safe(path) || !files[path] || files[path].length > MAX_TEXT)
      throw Error("Missing or oversized archive text file.");
    return decode(files[path]);
  };
  const notes = manifest.notes.map((note) => {
    if (typeof note.id !== "string" || seen.has(note.id))
      throw Error("Duplicate or invalid archive note ID.");
    seen.add(note.id);
    return {
      source: note.id,
      id: uuid(),
      text: text(note.file),
      trash: !!note.trash,
      pinned: !!note.pinned,
      versions: [],
    };
  });
  const lookup = new Map(notes.map((note) => [note.source, note]));
  for (const version of manifest.versions) {
    const note = lookup.get(version.note);
    if (!note) throw Error("History refers to a missing note.");
    note.versions.push({
      text: text(version.file),
      trash: !!version.trash,
      time: typeof version.time === "string" ? version.time : manifest.exported,
      sources: [],
      kind: "imported",
    });
  }
  return notes;
}
export function parseText(bytes) {
  if (bytes.length > MAX_TEXT) throw Error("Text file exceeds 2 MB.");
  return { id: uuid(), text: decode(bytes), trash: false, versions: [] };
}
