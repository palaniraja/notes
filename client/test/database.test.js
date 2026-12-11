import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { Store } from "../src/database.js";
import {
  openDoc,
  replaceText,
  snapshot,
  uuid,
  editText,
  makeRecord,
  setTrash,
  setPinned,
} from "../src/model.js";
function store(sqlite = new DatabaseSync(":memory:")) {
  return new Store({
    exec(options) {
      if (typeof options === "string") return sqlite.exec(options);
      const statement = sqlite.prepare(options.sql);
      if (options.returnValue) return statement.all(...(options.bind || []));
      return statement.run(...(options.bind || []));
    },
  });
}
test("oversized imported history rolls back without blocking the sync outbox", () => {
  const db = store(),
    doc = openDoc(),
    id = uuid();
  replaceText(doc, "Imported note");
  const version = {
    text: "x".repeat(2 * 1024 * 1024),
    trash: false,
    kind: "imported",
    time: new Date().toISOString(),
    sources: [],
  };

  assert.throws(
    () =>
      db.importNote({
        id,
        state: snapshot(doc),
        versions: Array(7).fill(version),
      }),
    /Sync record exceeds 12 MB/,
  );
  assert.equal(db.get(id), null);
  assert.deepEqual(db.history(id), []);
  assert.deepEqual(db.finalize(), []);
  doc.destroy();
});

test("durable pending state, duplicate delivery and cursor rollback", () => {
  const a = store(),
    b = store(),
    id = uuid(),
    doc = openDoc();
  replaceText(doc, "Durable\nbody");
  a.save({ id, state: snapshot(doc) });
  const root = JSON.parse(a.finalize()[0].body);
  b.receive({ entries: [root], cursor: "1" });
  b.receive({ entries: [root], cursor: "1" });
  assert.equal(b.get(id).text, "Durable\nbody");
  editText(doc, { start: 12, end: 12, insert: " x" });
  const invalid = makeRecord(id, doc, [uuid()]);
  assert.throws(
    () => b.receive({ entries: [invalid], cursor: "2" }),
    /Missing causal/,
  );
  assert.equal(b.setting("cursor"), "1");
  assert.equal(b.get(id).text, "Durable\nbody");
});
test("imported versions and original ciphertext survive replication and republishing", () => {
  const a = store(),
    b = store(),
    id = uuid(),
    doc = openDoc();
  replaceText(doc, "Imported note");
  a.importNote({
    id,
    state: snapshot(doc),
    versions: [
      {
        text: "historical branch",
        trash: false,
        kind: "imported",
        time: new Date().toISOString(),
        sources: [],
      },
    ],
  });
  const record = JSON.parse(a.finalize()[0].body);
  const envelope = {
    id: record.id,
    iv: "original nonce",
    data: "original ciphertext",
  };
  b.receive({ entries: [record], envelopes: [envelope], cursor: "1" });
  assert.equal(b.history(id)[0].text, "historical branch");
  b.republish();
  assert.deepEqual(JSON.parse(b.outbox()[0].envelope), envelope);
  assert.equal(b.setting("cursor"), "0");
});
test("20,000 note SQLite search and archive snapshot", () => {
  const db = store();
  const start = performance.now();
  db.transaction(() => {
    for (let i = 0; i < 20000; i++)
      db.run(
        "INSERT INTO notes(id,text,title,trash,state,updated) VALUES(?,?,?,?,?,?)",
        [
          uuid(),
          `Note ${i}\n${"ordinary text ".repeat(75)} marker${i}`,
          `Note ${i}`,
          0,
          "",
          "2026-01-01",
        ],
      );
  });
  const searchStart = performance.now();
  const result = db.list({ query: "marker19999" });
  const searchMs = performance.now() - searchStart;
  assert.equal(result.length, 1);
  assert.equal(db.stats().notes, 20000);
  assert.equal(db.archive().notes.length, 20000);
  console.log(
    `20k SQLite fixture: ${(searchStart - start).toFixed(0)} ms load, ${searchMs.toFixed(2)} ms search, ${(db.stats().bytes / 1048576).toFixed(1)} MB (native SQLite; not a phone/WASM benchmark).`,
  );
});

test("text search matches literal substrings in active and trashed notes", () => {
  const db = store();
  const active = uuid(),
    removed = uuid();
  for (const [id, text, trash] of [
    [active, "Research notes\nLiteral 100%_ value", false],
    [removed, "Archived\nResearch notes in trash", true],
  ]) {
    const doc = openDoc();
    replaceText(doc, text);
    setTrash(doc, trash);
    db.save({ id, state: snapshot(doc) });
    doc.destroy();
  }
  for (const trash of [false, true]) {
    assert.deepEqual(
      db
        .list({ query: "SEARCH NOTES", trash })
        .map((note) => note.id)
        .sort(),
      [active, removed].sort(),
    );
  }
  assert.deepEqual(
    db.list().map((note) => note.id),
    [active],
  );
  assert.deepEqual(
    db.list({ trash: true }).map((note) => note.id),
    [removed],
  );
  assert.equal(db.list({ query: "100%_" })[0].id, active);
  assert.equal(db.list({ query: "absent" }).length, 0);
});

test("permanent deletion removes content and wins over offline edits and replay", () => {
  const a = store(),
    b = store(),
    fresh = store();
  const id = uuid(),
    doc = openDoc();
  replaceText(doc, "Erase me\nPrivate history");
  a.save({ id, state: snapshot(doc) });
  assert.throws(() => a.deleteForever(id), /Move the note to Trash/);

  const root = JSON.parse(a.finalize()[0].body);
  b.receive({ entries: [root], cursor: "1" });
  replaceText(doc, "Erase me\nOffline edit");
  b.save({ id, state: snapshot(doc) });
  const stale = JSON.parse(b.finalize()[0].body);

  setTrash(doc, true);
  a.save({ id, state: snapshot(doc) });
  a.run("INSERT INTO versions VALUES(?,?,?)", [
    uuid(),
    id,
    JSON.stringify({ text: "Private history" }),
  ]);
  a.deleteForever(id);

  assert.equal(a.get(id), null);
  assert.equal(a.list({ query: "Erase" }).length, 0);
  assert.equal(a.history(id).length, 0);
  assert.equal(a.all("SELECT * FROM records WHERE note=?", [id]).length, 0);
  assert.equal(a.archive().notes.length, 0);
  assert.equal(a.archive().pending, 1);
  assert.throws(
    () => a.save({ id, state: snapshot(doc) }),
    /permanently deleted/,
  );

  const deletion = JSON.parse(a.outbox()[0].body);
  assert.deepEqual(Object.keys(deletion).sort(), [
    "deleted",
    "id",
    "note",
    "v",
  ]);
  for (const replica of [a, b, fresh]) {
    replica.receive({ entries: [deletion, root, stale], cursor: "4" });
    assert.equal(replica.get(id), null);
    assert.equal(replica.history(id).length, 0);
    assert.equal(
      replica.all("SELECT * FROM records WHERE note=?", [id]).length,
      0,
    );
  }

  a.acknowledge([deletion.id]);
  assert.equal(a.outbox().length, 0);
  a.republish();
  assert.equal(JSON.parse(a.outbox()[0].body).deleted, true);
  assert.throws(
    () =>
      fresh.receive({
        entries: [{ ...deletion, state: root.state }],
        cursor: "5",
      }),
    /Invalid permanent deletion/,
  );
  assert.equal(fresh.setting("cursor"), "4");
  doc.destroy();
});

test("pins persist, replicate, filter search, and survive trash restore", () => {
  const a = store(),
    b = store(),
    id = uuid(),
    doc = openDoc();
  replaceText(doc, "Pinned title\nneedle");
  setPinned(doc, true);
  a.save({ id, state: snapshot(doc) });
  const root = JSON.parse(a.finalize()[0].body);
  b.receive({ entries: [root], cursor: "1" });
  assert.equal(b.get(id).pinned, 1);
  assert.equal(b.stats().pins, 1);
  assert.equal(b.list({ pins: true, query: "NEEDLE" })[0].id, id);
  assert.equal(b.list({ pins: true, query: "absent" }).length, 0);
  assert.equal(b.archive().notes[0].pinned, 1);

  setTrash(doc, true);
  a.save({ id, state: snapshot(doc) });
  assert.equal(a.stats().pins, 0);
  assert.equal(a.list({ pins: true }).length, 0);
  setTrash(doc, false);
  a.save({ id, state: snapshot(doc) });
  assert.equal(a.stats().pins, 1);
  setPinned(doc, false);
  a.save({ id, state: snapshot(doc) });
  assert.equal(a.stats().pins, 0);
  doc.destroy();
});

test("schema 2 migration preserves notes and defaults pins to false", () => {
  const sqlite = new DatabaseSync(":memory:"),
    original = store(sqlite),
    doc = openDoc(),
    id = uuid();
  replaceText(doc, "Existing note");
  original.save({ id, state: snapshot(doc) });
  sqlite.exec(
    "DROP INDEX notes_pins; ALTER TABLE notes DROP COLUMN pinned; PRAGMA user_version=2",
  );
  const migrated = store(sqlite);
  assert.equal(migrated.get(id).text, "Existing note");
  assert.equal(migrated.get(id).pinned, 0);
  assert.equal(migrated.all("PRAGMA user_version")[0].user_version, 3);
  doc.destroy();
});

test("schema 1 migration preserves notes and persists permanent deletions", () => {
  const sqlite = new DatabaseSync(":memory:");
  const original = store(sqlite);
  const id = uuid(),
    doc = openDoc();
  replaceText(doc, "Migration note");
  setTrash(doc, true);
  original.save({ id, state: snapshot(doc) });

  sqlite.exec("DROP TABLE deletions; PRAGMA user_version=1");
  const migrated = store(sqlite);
  assert.equal(migrated.get(id).text, "Migration note");
  assert.equal(migrated.all("PRAGMA user_version")[0].user_version, 3);
  migrated.deleteForever(id);

  const reloaded = store(sqlite);
  assert.equal(reloaded.get(id), null);
  assert.equal(reloaded.outbox().length, 1);
  assert.throws(
    () => reloaded.save({ id, state: snapshot(doc) }),
    /permanently deleted/,
  );
  doc.destroy();
});
