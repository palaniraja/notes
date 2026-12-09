import test from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";
import { createArchive, parseArchive, parseText } from "../src/archive.js";
import { uuid } from "../src/model.js";
test("archive round trip preserves duplicate titles, trash and conflict text", () => {
  const id = uuid(),
    other = uuid();
  const notes = [
    { id, text: "Same\n🙂", title: "Same", trash: 0, pinned: 1 },
    { id: other, text: "Same\ntrashed", title: "Same", trash: 1 },
  ];
  const versions = [
    {
      id: uuid(),
      note: id,
      text: "old branch",
      kind: "branch",
      time: new Date().toISOString(),
    },
  ];
  const imported = parseArchive(
    createArchive({ notes, versions, pending: 2, lastSync: null }),
  );
  assert.equal(imported.length, 2);
  assert.notEqual(imported[0].id, id);
  assert.equal(imported[0].text, "Same\n🙂");
  assert.equal(imported[0].versions[0].text, "old branch");
  assert(imported[1].trash);
  assert.equal(imported[0].pinned, true);
  assert.equal(imported[1].pinned, false);
});
test("unsafe archive paths and invalid UTF-8 fail", () => {
  assert.throws(
    () => parseArchive(zipSync({ "../escape.txt": strToU8("bad") })),
    /Unsafe/,
  );
  assert.throws(() => parseText(new Uint8Array([255])));
});
