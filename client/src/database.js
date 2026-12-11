import {
  openDoc,
  textOf,
  trashed,
  pinned,
  titleOf,
  snapshot,
  makeRecord,
  integrate,
  uuid,
  validateRecord,
} from "./model.js";
import { makeDeletion, validateDeletion, purgeNote } from "./deletion.js";

export class Store {
  constructor(db) {
    this.db = db;

    const version = this.all("PRAGMA user_version")[0].user_version;
    if (version > 3)
      throw Error(
        "This database requires a newer Sticky version. Do not downgrade the app.",
      );

    db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = DELETE;
      PRAGMA secure_delete = ON;

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY,
        text TEXT NOT NULL,
        title TEXT NOT NULL,
        trash INTEGER NOT NULL,
        state TEXT NOT NULL,
        heads TEXT NOT NULL DEFAULT '[]',
        pending INTEGER NOT NULL DEFAULT 1,
        updated TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS notes_listing ON notes(trash, updated DESC, id);
      CREATE TABLE IF NOT EXISTS records (
        id TEXT PRIMARY KEY,
        note TEXT NOT NULL,
        body TEXT NOT NULL,
        envelope TEXT,
        sent INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS records_note ON records(note);
      CREATE INDEX IF NOT EXISTS records_outbox ON records(sent);
      CREATE TABLE IF NOT EXISTS versions (
        id TEXT PRIMARY KEY,
        note TEXT NOT NULL,
        body TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS versions_note ON versions(note);
      CREATE VIRTUAL TABLE IF NOT EXISTS search
        USING fts5(id UNINDEXED, title, text, tokenize='unicode61');

      CREATE TRIGGER IF NOT EXISTS notes_insert AFTER INSERT ON notes BEGIN
        INSERT INTO search VALUES(new.id, new.title, new.text);
      END;
      CREATE TRIGGER IF NOT EXISTS notes_delete AFTER DELETE ON notes BEGIN
        DELETE FROM search WHERE id = old.id;
      END;
      CREATE TRIGGER IF NOT EXISTS notes_update
        AFTER UPDATE OF text, title ON notes BEGIN
        DELETE FROM search WHERE id = old.id;
        INSERT INTO search VALUES(new.id, new.title, new.text);
      END;
      CREATE TABLE IF NOT EXISTS deletions (
        note TEXT PRIMARY KEY,
        id TEXT UNIQUE NOT NULL,
        body TEXT NOT NULL,
        envelope TEXT,
        sent INTEGER NOT NULL DEFAULT 0
      );
    `);

    this.transaction(() => {
      if (
        !this.all("PRAGMA table_info(notes)").some(
          (column) => column.name === "pinned",
        )
      )
        this.run(
          "ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0",
        );
      this.run(
        "CREATE INDEX IF NOT EXISTS notes_pins ON notes(pinned,trash,updated DESC,id)",
      );
      this.run("PRAGMA user_version = 3");
    });
  }

  all(sql, bind = []) {
    return this.db.exec({
      sql,
      bind,
      returnValue: "resultRows",
      rowMode: "object",
    });
  }

  run(sql, bind = []) {
    this.db.exec({ sql, bind });
  }

  transaction(fn) {
    this.run("BEGIN IMMEDIATE");
    try {
      const value = fn();
      this.run("COMMIT");
      return value;
    } catch (error) {
      this.run("ROLLBACK");
      throw error;
    }
  }

  setting(key, value) {
    if (value !== undefined)
      this.run(
        "INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        [key, JSON.stringify(value)],
      );
    const row = this.all("SELECT value FROM settings WHERE key=?", [key])[0];
    return row ? JSON.parse(row.value) : null;
  }

  get(id) {
    return this.all("SELECT * FROM notes WHERE id=?", [id])[0] || null;
  }

  save({ id = uuid(), state }) {
    if (this.all("SELECT note FROM deletions WHERE note=?", [id]).length)
      throw Error("This note was permanently deleted.");

    const doc = openDoc(state);
    try {
      const record = makeRecord(id, doc, []);
      validateRecord(record);
      const text = textOf(doc),
        time = new Date().toISOString();
      this.run(
        `INSERT INTO notes(id,text,title,trash,pinned,state,updated) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET text=excluded.text,title=excluded.title,trash=excluded.trash,pinned=excluded.pinned,state=excluded.state,pending=1,updated=excluded.updated`,
        [id, text, titleOf(text), +trashed(doc), +pinned(doc), state, time],
      );
      return this.get(id);
    } finally {
      doc.destroy();
    }
  }

  list({ query = "", trash = false, pins = false, offset = 0 } = {}) {
    if (pins)
      return this.all(
        "SELECT id,title,updated,trash,pinned,CASE WHEN instr(text,char(10))>0 THEN substr(text,instr(text,char(10))+1,160) ELSE '' END AS preview FROM notes WHERE pinned=1 AND trash=0 AND instr(lower(text),lower(?))>0 ORDER BY updated DESC,id LIMIT 100 OFFSET ?",
        [query, offset],
      );
    if (query)
      return this.all(
        "SELECT id,title,updated,trash,CASE WHEN instr(text,char(10))>0 THEN substr(text,instr(text,char(10))+1,160) ELSE '' END AS preview FROM notes WHERE instr(lower(text),lower(?))>0 ORDER BY updated DESC,id LIMIT 100 OFFSET ?",
        [query, offset],
      );
    return this.all(
      "SELECT id,title,updated,trash,CASE WHEN instr(text,char(10))>0 THEN substr(text,instr(text,char(10))+1,160) ELSE '' END AS preview FROM notes WHERE trash=? ORDER BY updated DESC,id LIMIT 100 OFFSET ?",
      [+trash, offset],
    );
  }

  finalize() {
    return this.transaction(() => {
      for (const note of this.all("SELECT * FROM notes WHERE pending=1")) {
        const doc = openDoc(note.state);
        const record = makeRecord(note.id, doc, JSON.parse(note.heads));
        record.versions = this.history(note.id).filter(
          (version) => version.kind === "imported",
        );
        validateRecord(record);

        doc.destroy();
        this.run("INSERT INTO records(id,note,body) VALUES(?,?,?)", [
          record.id,
          note.id,
          JSON.stringify(record),
        ]);
        this.run("UPDATE notes SET heads=?,pending=0 WHERE id=?", [
          JSON.stringify([record.id]),
          note.id,
        ]);
      }
      return this.outbox();
    });
  }

  deleteForever(id) {
    return this.transaction(() => {
      const note = this.get(id);
      if (!note?.trash)
        throw Error("Move the note to Trash before permanent deletion.");

      const record = makeDeletion(id);
      purgeNote(this, id);
      this.run("INSERT INTO deletions(note,id,body) VALUES(?,?,?)", [
        id,
        record.id,
        JSON.stringify(record),
      ]);
    });
  }

  republish() {
    return this.transaction(() => {
      this.run("UPDATE records SET sent=0");
      this.run("UPDATE deletions SET sent=0");
      this.setting("cursor", "0");
      this.setting("lastSync", null);
    });
  }

  outbox() {
    return this.all(
      "SELECT id,body,envelope FROM (SELECT id,body,envelope,0 AS priority,rowid AS position FROM deletions WHERE sent=0 UNION ALL SELECT id,body,envelope,1 AS priority,rowid AS position FROM records WHERE sent=0) ORDER BY priority,position LIMIT 25",
    );
  }

  envelope({ id, envelope }) {
    this.run("UPDATE records SET envelope=? WHERE id=? AND envelope IS NULL", [
      JSON.stringify(envelope),
      id,
    ]);

    this.run(
      "UPDATE deletions SET envelope=? WHERE id=? AND envelope IS NULL",
      [JSON.stringify(envelope), id],
    );

    return this.all(
      "SELECT envelope FROM records WHERE id=? UNION ALL SELECT envelope FROM deletions WHERE id=?",
      [id, id],
    )[0];
  }

  acknowledge(ids) {
    this.transaction(() => {
      for (const id of ids) {
        this.run("UPDATE records SET sent=1 WHERE id=?", [id]);
        this.run("UPDATE deletions SET sent=1 WHERE id=?", [id]);
      }
    });
  }

  receive({ entries, envelopes = [], cursor }) {
    const encrypted = new Map(
      envelopes.map((envelope) => [envelope.id, envelope]),
    );

    return this.transaction(() => {
      for (const record of entries) {
        if (record.deleted === true) {
          validateDeletion(record);

          const known = this.all("SELECT note FROM deletions WHERE note=?", [
            record.note,
          ])[0];
          purgeNote(this, record.note);

          if (!known)
            this.run(
              "INSERT INTO deletions(note,id,body,envelope,sent) VALUES(?,?,?,?,1)",
              [
                record.note,
                record.id,
                JSON.stringify(record),
                encrypted.has(record.id)
                  ? JSON.stringify(encrypted.get(record.id))
                  : null,
              ],
            );

          continue;
        }

        validateRecord(record);

        if (
          this.all("SELECT note FROM deletions WHERE note=?", [record.note])
            .length
        )
          continue;

        const existing = this.all("SELECT body FROM records WHERE id=?", [
          record.id,
        ])[0];

        if (existing) {
          if (existing.body !== JSON.stringify(record))
            throw Error("Record identity mismatch.");
          if (encrypted.has(record.id))
            this.run(
              "UPDATE records SET envelope=COALESCE(envelope,?) WHERE id=?",
              [JSON.stringify(encrypted.get(record.id)), record.id],
            );

          continue;
        }

        const note = this.get(record.note);
        if (note?.pending)
          throw Error(
            "Local edits must be published before receiving remote changes.",
          );
        const records = new Map(
          this.all("SELECT body FROM records WHERE note=?", [record.note]).map(
            (r) => {
              const body = JSON.parse(r.body);
              return [body.id, body];
            },
          ),
        );
        const doc = openDoc(note?.state);
        try {
          const result = integrate(
            { doc, records, heads: JSON.parse(note?.heads || "[]") },
            record,
          );
          const text = textOf(doc);
          this.run(
            `INSERT INTO notes(id,text,title,trash,pinned,state,heads,pending,updated) VALUES(?,?,?,?,?,?,?,0,?) ON CONFLICT(id) DO UPDATE SET text=excluded.text,title=excluded.title,trash=excluded.trash,pinned=excluded.pinned,state=excluded.state,heads=excluded.heads,updated=excluded.updated`,
            [
              record.note,
              text,
              titleOf(text),
              +trashed(doc),
              +pinned(doc),
              snapshot(doc),
              JSON.stringify(result.heads),
              record.time,
            ],
          );
          this.run(
            "INSERT INTO records(id,note,body,envelope,sent) VALUES(?,?,?,?,1)",
            [
              record.id,
              record.note,
              JSON.stringify(record),
              encrypted.has(record.id)
                ? JSON.stringify(encrypted.get(record.id))
                : null,
            ],
          );
          for (const version of [
            ...result.versions,
            ...(record.versions || []),
          ])
            this.run("INSERT OR IGNORE INTO versions VALUES(?,?,?)", [
              version.id,
              record.note,
              JSON.stringify(version),
            ]);
        } finally {
          doc.destroy();
        }
      }
      this.setting("cursor", cursor);
    });
  }

  history(id) {
    return this.all(
      "SELECT body FROM versions WHERE note=? ORDER BY rowid DESC",
      [id],
    ).map((row) => JSON.parse(row.body));
  }

  archive() {
    return this.transaction(() => ({
      notes: this.all("SELECT id,text,title,trash,pinned,updated FROM notes"),
      versions: this.all("SELECT body FROM versions").map((row) =>
        JSON.parse(row.body),
      ),
      lastSync: this.setting("lastSync"),
      pending:
        this.all("SELECT count(*) AS n FROM notes WHERE pending=1")[0].n +
        this.all("SELECT count(*) AS n FROM records WHERE sent=0")[0].n +
        this.all("SELECT count(*) AS n FROM deletions WHERE sent=0")[0].n,
    }));
  }

  importNote({ id, state, versions = [] }) {
    return this.transaction(() => {
      if (this.get(id)) return;
      this.save({ id, state });
      for (const version of versions) {
        const value = { ...version, id: uuid(), note: id };
        this.run("INSERT INTO versions VALUES(?,?,?)", [
          value.id,
          id,
          JSON.stringify(value),
        ]);
      }

      const doc = openDoc(state);
      try {
        validateRecord({
          ...makeRecord(id, doc, []),
          versions: this.history(id),
        });
      } finally {
        doc.destroy();
      }
    });
  }

  stats() {
    return {
      notes: this.all("SELECT count(*) AS n FROM notes")[0].n,
      trash: this.all("SELECT count(*) AS n FROM notes WHERE trash=1")[0].n,
      pins: this.all(
        "SELECT count(*) AS n FROM notes WHERE pinned=1 AND trash=0",
      )[0].n,
      bytes:
        this.all("PRAGMA page_count")[0].page_count *
        this.all("PRAGMA page_size")[0].page_size,
    };
  }
}
