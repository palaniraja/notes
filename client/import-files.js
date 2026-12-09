import { open, readdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { Sync } from "./src/sync.js";
import { readEnvelope, migrateRoutes } from "./src/sync-routing.js";
import { seal } from "./src/crypto.js";
import {
  MAX_TEXT,
  openDoc,
  replaceText,
  makeRecord,
  validateRecord,
  uuid,
  titleOf,
  textOf,
  snapshot,
  unbase64,
  Y,
} from "./src/model.js";

async function readNote(path) {
  const file = await open(path, "r");
  try {
    if ((await file.stat()).size > MAX_TEXT) throw Error("File exceeds 2 MB.");
    const bytes = await file.readFile();
    if (bytes.length > MAX_TEXT) throw Error("File exceeds 2 MB.");
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } finally {
    await file.close();
  }
}

async function existingTitles(sync) {
  const states = new Map();
  const records = new Map();
  const deleted = new Set();
  let cursor = "0";
  for (;;) {
    const page = await sync.request(`records?after=${cursor}`);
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
      throw Error("Invalid sync page while reading existing titles.");
    for (const envelope of page.entries) {
      const record = await readEnvelope(sync, envelope);
      if (record.deleted) {
        deleted.add(record.note);
        states.delete(record.note);
        continue;
      }
      if (deleted.has(record.note)) continue;

      if (record.id !== envelope.id)
        throw Error("Encrypted record identity mismatch.");
      if (records.has(record.id))
        throw Error("Duplicate record in server log.");
      for (const parent of record.parents)
        if (records.get(parent) !== record.note)
          throw Error("Missing or invalid causal parent.");
      const note = states.get(record.note) || {
        id: record.note,
        heads: new Set(),
      };
      const doc = openDoc(note.state);
      try {
        Y.applyUpdate(doc, unbase64(record.state));
        note.state = snapshot(doc);
        for (const parent of record.parents) note.heads.delete(parent);
        note.heads.add(record.id);
        states.set(record.note, note);
        records.set(record.id, record.note);
      } finally {
        doc.destroy();
      }
    }
    cursor = page.cursor;
    if (!page.more) break;
  }
  const titles = new Map();
  for (const note of states.values()) {
    const doc = openDoc(note.state);
    try {
      const title = titleOf(textOf(doc));
      titles.set(title, titles.has(title) ? null : note);
    } finally {
      doc.destroy();
    }
  }
  return titles;
}

export async function importFiles({
  directory,
  url,
  token,
  passphrase,
  log = console.log,
}) {
  if (!directory)
    throw Error('Specify a folder: make import-files DIR="/path/to/notes"');
  if (!url || !token || !passphrase)
    throw Error(
      "Set STICKY_URL, STICKY_TOKEN and STICKY_PASSPHRASE before importing.",
    );
  const folder = resolve(directory);
  const files = (await readdir(folder, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.(txt|md)$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  if (!files.length)
    throw Error("No .txt or .md files found directly in that folder.");
  if (files.length > 25000) throw Error("Import at most 25,000 files at once.");
  const sourceTitles = new Map();
  for (const name of files) {
    try {
      const title = titleOf(await readNote(join(folder, name)));
      if (sourceTitles.has(title))
        throw Error(
          `Multiple source files have title ${JSON.stringify(title)}.`,
        );
      sourceTitles.set(title, name);
    } catch (error) {
      throw Error(`Cannot import ${JSON.stringify(name)}: ${error.message}`);
    }
  }
  log(
    `Validated ${files.length} files. Matching titles update existing notes; source files will not change.`,
  );
  const settings = new Map();
  const sync = new Sync(
    async (method, { key, value }) => {
      if (method !== "setting")
        throw Error("Unexpected importer database operation.");
      if (value !== undefined) settings.set(key, value);
      return settings.get(key);
    },
    () => {},
  );
  let imported = 0;
  let unchanged = 0;
  let updated = 0;
  try {
    await sync.connect(url, token, passphrase);
    await migrateRoutes(sync);
    log("Reading encrypted server notes to check existing titles…");
    const titles = await existingTitles(sync);
    for (const title of sourceTitles.keys())
      if (titles.has(title) && !titles.get(title))
        throw Error(
          `Multiple server notes have title ${JSON.stringify(title)}. Rename them before importing.`,
        );
    for (const name of files) {
      const text = await readNote(join(folder, name));
      const title = titleOf(text);
      if (sourceTitles.get(title) !== name)
        throw Error(
          "Source title changed during import. Restart with stable source files.",
        );
      const note = titles.get(title);
      const doc = openDoc(note?.state);
      let record;
      try {
        if (note && textOf(doc) === text) {
          unchanged++;
          log(`Unchanged: ${JSON.stringify(name)}`);
          continue;
        }
        replaceText(doc, text);
        record = makeRecord(
          note?.id || uuid(),
          doc,
          note ? [...note.heads] : [],
        );
        validateRecord(record);
      } finally {
        doc.destroy();
      }
      const envelope = await seal(
        sync.key,
        sync.config.id,
        record.id,
        "record",
        record,
      );
      let result;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          result = await sync.request("records", "POST", {
            entries: [{ ...envelope, note: record.note }],
          });
          break;
        } catch (error) {
          if (attempt === 2) throw error;
          await new Promise((resolve) =>
            setTimeout(resolve, 500 * (attempt + 1)),
          );
        }
      }
      if (result.ids?.length !== 1 || result.ids[0] !== record.id)
        throw Error("Invalid server acknowledgement.");
      imported++;
      if (note) updated++;
      titles.set(title, {
        id: record.note,
        state: record.state,
        heads: new Set([record.id]),
      });
      log(`Imported ${imported}/${files.length}: ${JSON.stringify(name)}`);
    }
    log(
      `Import complete: ${imported - updated} created, ${updated} updated, ${unchanged} unchanged. Sync your browsers to download the notes.`,
    );
    return imported;
  } catch (error) {
    throw Error(
      `Import stopped after ${imported}/${files.length} acknowledged files: ${error.message} A failed upload may have reached the server. Rerunning checks current server titles before importing.`,
    );
  } finally {
    sync.key = null;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const passphrase = process.env.STICKY_PASSPHRASE;
  delete process.env.STICKY_PASSPHRASE;
  importFiles({
    directory: process.argv[2],
    url: process.env.STICKY_URL,
    token: process.env.STICKY_TOKEN,
    passphrase,
  }).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
