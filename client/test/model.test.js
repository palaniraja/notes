import test from "node:test";
import assert from "node:assert/strict";
import {
  openDoc,
  replaceText,
  editText,
  textOf,
  makeRecord,
  integrate,
  snapshot,
  setTrash,
  pinned,
  setPinned,
  trashed,
  uuid,
  inputOperation,
  searchExpression,
} from "../src/model.js";
import { newVault, unlock, seal, decrypt } from "../src/crypto.js";
import { makeDeletion } from "../src/deletion.js";
import { readEnvelope } from "../src/sync-routing.js";
import { Sync } from "../src/sync.js";

test("sync polls remote changes with bounded idle delay and capped failure backoff", async () => {
  let requests = 0,
    pending = false,
    unavailable = false;
  const sync = new Sync(
    async (method, args) => {
      if (method === "outbox") return pending ? [{ id: "pending" }] : [];
      if (method === "setting" && args.key === "cursor") return "0";
    },
    () => {},
  );
  sync.key = {};
  sync.request = async (path) => {
    requests++;
    if (unavailable) throw Error("Unavailable");
    return path === "routes"
      ? { entries: [] }
      : { entries: [], cursor: "0", more: false };
  };
  sync.push = async () => {
    pending = false;
  };
  const receive = async () =>
    assert.fail("Empty sync must not refresh the editor");
  await sync.run(receive, receive, { remote: false });
  assert.equal(requests, 2);
  assert.equal(sync.idleDelay, 60000);
  sync.nextAttempt = 0;
  await sync.run(receive, receive, { remote: false });
  assert.equal(requests, 2);
  for (const delay of [120000, 300000, 300000]) {
    sync.nextAttempt = 0;
    sync.nextRemote = 0;
    await sync.run(receive, receive, { remote: false });
    assert.equal(sync.idleDelay, delay);
  }
  const idleRequests = requests;
  sync.nextAttempt = 0;
  pending = true;
  await sync.run(receive, receive, { remote: false });
  assert.equal(requests, idleRequests + 2);
  assert.equal(sync.idleDelay, 15000);
  await sync.run(receive, receive);
  assert.equal(requests, idleRequests + 2);
  unavailable = true;
  for (const delay of [
    30000, 60000, 120000, 240000, 480000, 960000, 1920000, 3600000, 3600000,
  ]) {
    sync.nextAttempt = 0;
    await assert.rejects(sync.run(receive, receive), /Unavailable/);
    assert.equal(sync.delay, delay);
    const before = requests;
    await sync.run(receive, receive);
    assert.equal(requests, before);
  }
  const before = requests;
  await assert.rejects(
    sync.run(receive, receive, { force: true }),
    /Unavailable/,
  );
  assert.equal(requests, before + 1);
  unavailable = false;
  await sync.run(receive, receive, { force: true });
  assert.equal(sync.idleDelay, 15000);
  assert.equal(sync.retryPending, false);
  assert.equal(sync.delay, 15000);
});

function replica(state) {
  return { doc: openDoc(state), records: new Map(), heads: [] };
}
function apply(replica, record) {
  const result = integrate(replica, record);
  replica.heads = result.heads;
  return result.versions;
}
function publish(replica, note) {
  const record = makeRecord(note, replica.doc, replica.heads);
  apply(replica, record);
  return record;
}
test("concurrent pin changes converge and observed unpin clears the pin", () => {
  const note = uuid(),
    a = replica(),
    b = replica();
  replaceText(a.doc, "Pin convergence");
  const root = publish(a, note);
  apply(b, root);
  setPinned(a.doc, true);
  setPinned(b.doc, false);
  const left = publish(a, note),
    right = publish(b, note);
  apply(a, right);
  apply(b, left);
  assert.equal(pinned(a.doc), pinned(b.doc));
  setPinned(a.doc, false);
  apply(b, publish(a, note));
  assert.equal(pinned(b.doc), false);
  a.doc.destroy();
  b.doc.destroy();
});

test("three offline replicas converge and preserve exact branch versions", () => {
  const note = uuid(),
    a = replica();
  replaceText(a.doc, "Title\nbase");
  const root = publish(a, note),
    b = replica(),
    c = replica();
  apply(b, root);
  apply(c, root);
  editText(a.doc, { start: 10, end: 10, insert: " A" });
  editText(b.doc, { start: 10, end: 10, insert: " B" });
  editText(c.doc, { start: 10, end: 10, insert: " C" });
  const ra = publish(a, note),
    rb = publish(b, note),
    rc = publish(c, note);
  const versions = apply(a, rb);
  assert(versions.some((v) => v.text === "Title\nbase A"));
  assert(versions.some((v) => v.text === "Title\nbase B"));
  apply(a, rc);
  apply(b, rc);
  apply(b, ra);
  apply(c, ra);
  apply(c, rb);
  assert.equal(textOf(a.doc), textOf(b.doc));
  assert.equal(textOf(a.doc), textOf(c.doc));
  assert.deepEqual(apply(a, rb), []);
  replaceText(a.doc, "restored");
  const restore = publish(a, note);
  assert.equal(apply(b, restore).length, 0);
  assert.equal(textOf(b.doc), "restored");
});
test("concurrent delete wins, observing restore succeeds", () => {
  const note = uuid(),
    a = replica(),
    b = replica();
  replaceText(a.doc, "hello");
  const root = publish(a, note);
  apply(b, root);
  setTrash(a.doc, true);
  const deletion = publish(a, note);
  replaceText(b.doc, "hello edited");
  const edit = publish(b, note);
  apply(a, edit);
  apply(b, deletion);
  assert(trashed(a.doc));
  assert(trashed(b.doc));
  assert.equal(textOf(a.doc), "hello edited");
  setTrash(b.doc, false);
  const restore = publish(b, note);
  apply(a, restore);
  assert(!trashed(a.doc));
});
test("causal ancestry is required and reload preserves unsent state", () => {
  const a = replica(),
    note = uuid();
  replaceText(a.doc, "x");
  const r = publish(a, note);
  replaceText(a.doc, "xy");
  const next = publish(a, note);
  assert.throws(() => apply(replica(), next), /Missing causal/);
  assert.equal(textOf(openDoc(snapshot(a.doc))), "xy");
  const b = replica();
  apply(b, r);
  assert.equal(apply(b, next).length, 0);
});
test("input coordinates preserve insertion inside repeated text", () => {
  assert.deepEqual(
    inputOperation("AxxxxB", "AxxxxxB", { start: 2, end: 2 }, "insertText"),
    { start: 2, end: 2, insert: "x" },
  );
  assert.equal(
    searchExpression('hello OR "world"'),
    '"hello"* AND "OR"* AND "world"*',
  );
});
test("encryption rejects wrong passwords and authenticated-header changes", async () => {
  const { key, config } = await newVault("a long test passphrase");
  const recovered = await unlock("a long test passphrase", config);
  const id = uuid();
  const envelope = await seal(key, config.id, id, "record", {
    secret: "hello",
  });
  assert.deepEqual(await decrypt(recovered, config.id, "record", envelope), {
    secret: "hello",
  });
  await assert.rejects(unlock("a wrong test passphrase", config));
  await assert.rejects(decrypt(key, uuid(), "record", envelope));
});

test("encrypted deletion routing must match its authenticated marker", async () => {
  const { key, config } = await newVault("permanent deletion test passphrase");
  const sync = { key, config };
  const record = makeDeletion(uuid());
  const encrypted = await seal(key, config.id, record.id, "record", record);
  const envelope = { ...encrypted, note: record.note, deleted: true };

  assert.deepEqual(await readEnvelope(sync, envelope), record);
  await assert.rejects(
    readEnvelope(sync, { ...envelope, note: uuid() }),
    /routing mismatch/,
  );
  await assert.rejects(
    readEnvelope(sync, { ...envelope, deleted: false }),
    /routing mismatch/,
  );
  await assert.rejects(readEnvelope(sync, { ...envelope, id: uuid() }));
});
