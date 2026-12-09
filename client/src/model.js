import * as Y from "yjs";

export const MAX_TEXT = 2 * 1024 * 1024;
export const MAX_RECORD = 12 * 1024 * 1024;
export const uuid = () => crypto.randomUUID();
export const base64 = (bytes) => {
  let result = "";
  for (let i = 0; i < bytes.length; i += 8192)
    result += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(result);
};
export const unbase64 = (value) =>
  Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
export const snapshot = (doc) => base64(Y.encodeStateAsUpdate(doc));
export function openDoc(state) {
  const doc = new Y.Doc();
  if (state) Y.applyUpdate(doc, unbase64(state));
  return doc;
}
export const textOf = (doc) => doc.getText("text").toString();
export const trashed = (doc) => [...doc.getMap("trash").values()].some(Boolean);
export const pinned = (doc) => doc.getMap("metadata").get("pinned") === true;
export function setPinned(doc, value) {
  doc.transact(() => doc.getMap("metadata").set("pinned", !!value), "local");
}
export const titleOf = (text) => text.split("\n", 1)[0].trim() || "Untitled";
export function setTrash(doc, value) {
  doc.transact(() => {
    const map = doc.getMap("trash");
    if (value) map.set(uuid(), true);
    else for (const key of map.keys()) map.set(key, false);
  }, "local");
}
export function replaceText(doc, value) {
  if (new TextEncoder().encode(value).length > MAX_TEXT)
    throw Error("Note exceeds the 2 MB text limit.");
  const text = doc.getText("text");
  const old = text.toString();
  let start = 0;
  while (
    start < old.length &&
    start < value.length &&
    old[start] === value[start]
  )
    start++;
  let end = old.length;
  let nextEnd = value.length;
  while (
    end > start &&
    nextEnd > start &&
    old[end - 1] === value[nextEnd - 1]
  ) {
    end--;
    nextEnd--;
  }
  doc.transact(() => {
    if (end > start) text.delete(start, end - start);
    if (nextEnd > start) text.insert(start, value.slice(start, nextEnd));
  }, "local");
}
export function editText(doc, { start, end, insert }) {
  const text = doc.getText("text");
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end < start ||
    end > text.length ||
    typeof insert !== "string"
  )
    throw Error("Invalid text operation.");
  if (
    new TextEncoder().encode(
      text.toString().slice(0, start) + insert + text.toString().slice(end),
    ).length > MAX_TEXT
  )
    throw Error("Note exceeds the 2 MB text limit.");
  doc.transact(() => {
    if (end > start) text.delete(start, end - start);
    if (insert) text.insert(start, insert);
  }, "local");
}
export function makeRecord(note, doc, parents) {
  return {
    v: 1,
    id: uuid(),
    note,
    parents: [...parents].sort(),
    state: snapshot(doc),
    time: new Date().toISOString(),
  };
}
export function validateRecord(record) {
  if (
    !record ||
    record.v !== 1 ||
    !isID(record.id) ||
    !isID(record.note) ||
    !Array.isArray(record.parents) ||
    record.parents.length > 10000 ||
    !record.parents.every(isID) ||
    new Set(record.parents).size !== record.parents.length ||
    record.parents.includes(record.id) ||
    typeof record.state !== "string" ||
    record.state.length > MAX_RECORD ||
    typeof record.time !== "string" ||
    !Number.isFinite(Date.parse(record.time))
  )
    throw Error("Invalid sync record.");
  if (
    record.versions !== undefined &&
    (!Array.isArray(record.versions) ||
      record.versions.length > 10000 ||
      record.versions.some(
        (version) =>
          !isID(version.id) ||
          version.note !== record.note ||
          typeof version.text !== "string" ||
          new TextEncoder().encode(version.text).length > MAX_TEXT ||
          version.kind !== "imported",
      ))
  )
    throw Error("Invalid imported history.");
  if (JSON.stringify(record).length > MAX_RECORD)
    throw Error(
      "Sync record exceeds 12 MB. Export this note and reduce imported history.",
    );
  const doc = openDoc(record.state);
  if (new TextEncoder().encode(textOf(doc)).length > MAX_TEXT) {
    doc.destroy();
    throw Error("Remote note exceeds the text limit.");
  }
  doc.destroy();
}
export const isID = (value) =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
export function ancestors(id, records) {
  const seen = new Set();
  const stack = [id];
  while (stack.length) {
    const next = stack.pop();
    if (seen.has(next)) continue;
    const record = records.get(next);
    if (!record)
      throw Error("Missing causal parent. Sync stopped without advancing.");
    seen.add(next);
    stack.push(...record.parents);
  }
  return seen;
}
export function integrate({ doc, records, heads }, record) {
  validateRecord(record);
  if (records.has(record.id)) {
    if (JSON.stringify(records.get(record.id)) !== JSON.stringify(record))
      throw Error("Record ID reused with different content.");
    return { heads, versions: [] };
  }
  for (const parent of record.parents) {
    if (!records.has(parent))
      throw Error("Missing causal parent. Sync stopped without advancing.");
    if (records.get(parent).note !== record.note)
      throw Error("Causal parent belongs to another note.");
  }
  const nextRecords = new Map(records).set(record.id, record);
  const observed = ancestors(record.id, nextRecords);
  const concurrent = heads.filter(
    (id) => !observed.has(id) && !ancestors(id, records).has(record.id),
  );
  const versions = [];
  const version = (r) => {
    const branch = openDoc(r.state);
    try {
      return {
        id: r.id,
        note: r.note,
        text: textOf(branch),
        trash: trashed(branch),
        time: r.time,
        sources: [r.id],
        kind: "branch",
      };
    } finally {
      branch.destroy();
    }
  };
  for (const id of concurrent) versions.push(version(records.get(id)));
  if (concurrent.length) versions.push(version(record));
  const selectionType = doc.getText("text");
  const before = selectionType.toString();
  Y.applyUpdate(doc, unbase64(record.state), "remote");
  const nextHeads = [
    ...heads.filter((id) => !observed.has(id)),
    record.id,
  ].sort();
  if (concurrent.length)
    versions.push({
      id: `merge:${nextHeads.join(":")}`,
      note: record.note,
      text: textOf(doc),
      trash: trashed(doc),
      time: record.time,
      sources: nextHeads,
      kind: "merged",
    });
  records.set(record.id, record);
  return { heads: nextHeads, versions, changed: before !== textOf(doc) };
}
export function searchExpression(query) {
  return (query.match(/[\p{L}\p{N}_]+/gu) || [])
    .map((word) => `"${word}"*`)
    .join(" AND ");
}
export function inputOperation(old, value, selection, inputType) {
  if (selection) {
    let { start, end } = selection;
    if (start === end && inputType === "deleteContentBackward")
      start = Math.max(
        0,
        start - (old.codePointAt(start - 2) > 0xffff ? 2 : 1),
      );
    if (start === end && inputType === "deleteContentForward")
      end = Math.min(old.length, end + (old.codePointAt(end) > 0xffff ? 2 : 1));
    const length = value.length - (old.length - (end - start));
    if (
      length >= 0 &&
      value.slice(0, start) === old.slice(0, start) &&
      value.slice(start + length) === old.slice(end)
    )
      return { start, end, insert: value.slice(start, start + length) };
  }
  let start = 0;
  while (
    start < old.length &&
    start < value.length &&
    old[start] === value[start]
  )
    start++;
  let end = old.length,
    nextEnd = value.length;
  while (
    end > start &&
    nextEnd > start &&
    old[end - 1] === value[nextEnd - 1]
  ) {
    end--;
    nextEnd--;
  }
  return { start, end, insert: value.slice(start, nextEnd) };
}
export { Y };
