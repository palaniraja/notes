import { isID, uuid } from "./model.js";

export function makeDeletion(note) {
  return { v: 2, id: uuid(), note, deleted: true };
}

export function validateDeletion(record) {
  if (
    !record ||
    record.v !== 2 ||
    !isID(record.id) ||
    !isID(record.note) ||
    record.deleted !== true ||
    Object.keys(record).sort().join(",") !== "deleted,id,note,v"
  )
    throw Error("Invalid permanent deletion marker.");
}

export function validateRouting(envelope, record) {
  if (
    (envelope.note !== undefined && envelope.note !== record.note) ||
    Boolean(envelope.deleted) !== Boolean(record.deleted)
  )
    throw Error("Encrypted record routing mismatch.");
}

export function purgeNote(store, note) {
  store.run("DELETE FROM versions WHERE note=?", [note]);
  store.run("DELETE FROM records WHERE note=?", [note]);
  store.run("DELETE FROM notes WHERE id=?", [note]);
}
