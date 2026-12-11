import {
  Y,
  openDoc,
  snapshot,
  textOf,
  editText,
  replaceText,
  setTrash,
  trashed,
  pinned,
  setPinned,
  inputOperation,
  uuid,
} from "./model.js";
import { Sync } from "./sync.js";
import { installTitleBackground } from "./title-background.js";
import { error, indicate, status } from "./status.js";
import { updateNoteTimes, updateDetailTime } from "./timestamps.js";
import { installLayout } from "./layout.js";
import { installNavigation } from "./navigation.js";
import { installArchives } from "./archive-view.js";
import { installSettings } from "./settings.js";
import { installNoteList } from "./note-list.js";
import { installHistory } from "./history-view.js";
import { installDeletion, showDeletionAction } from "./deletion-view.js";

const $ = (id) => document.getElementById(id);

let worker;
let current;
let doc;
let undo;
let beforeInput;
let compositionStart;
let composing = false;

let serial = 0;

let pendingSaves = 0;
let saveChain = Promise.resolve();
let operationChain = Promise.resolve();

let sync;
let registered;
let noteList;
let updateTitleBackground = () => {};

let saveTimer;
let releaseSave;

const requests = new Map();
const queuedSaves = new Map();

function db(method, args) {
  return new Promise((resolve, reject) => {
    const id = ++serial;
    requests.set(id, { resolve, reject });
    worker.postMessage({ id, method, args });
  });
}

function exclusive(fn) {
  const next = operationChain.then(fn);
  operationChain = next.catch(error);

  return next;
}

function persist() {
  if (!doc || !current) return;

  queuedSaves.set(current, snapshot(doc));
  indicate("save-status", "Unsaved changes", "busy");
  clearTimeout(saveTimer);

  if (pendingSaves) {
    saveTimer = setTimeout(() => releaseSave?.(), 750);
    return saveChain;
  }

  const idle = new Promise((resolve) => {
    releaseSave = resolve;
  });
  saveTimer = setTimeout(() => releaseSave?.(), 750);

  return writeSaves(idle);
}

function flushSaves() {
  clearTimeout(saveTimer);
  releaseSave?.();

  return saveChain;
}

function writeSaves(idle) {
  if (pendingSaves) return saveChain;

  pendingSaves = 1;

  saveChain = saveChain.then(async () => {
    await idle;

    while (queuedSaves.size) {
      const [id, state] = queuedSaves.entries().next().value;
      queuedSaves.delete(id);

      const note = await db("save", { id, state });
      if (id === current) updateDetailTime(note.updated);
    }

    pendingSaves = 0;
    clearTimeout(persist.refreshTimer);
    persist.refreshTimer = setTimeout(() => refresh().catch(error), 200);

    indicate("save-status", "Saved", "ready");
  });

  saveChain.catch((failure) => {
    $("editor").readOnly = true;
    indicate("save-status", "Not saved", "error");
    $("save-status").title = "Save failed — copy your text before reloading";
    error(failure);
  });

  return saveChain;
}

function refresh(append = false) {
  return noteList.refresh(append);
}

function clearSelection() {
  current = null;
  undo?.destroy();
  doc?.destroy();
  undo = null;
  doc = null;

  $("editor").value = "";
  $("editor").disabled = true;
  $("note-updated").textContent = "";
  $("note-updated").removeAttribute("datetime");
  $("note-updated").removeAttribute("title");
  $("note-updated").removeAttribute("aria-label");

  for (const name of ["undo", "redo", "history", "trash-note", "pin-note"])
    $(name).disabled = true;

  $("pin-note").setAttribute("aria-pressed", "false");
  showDeletionAction(false);
  indicate("save-status", "No note", "busy");
  $("save-status").textContent = "No note";
  document.body.classList.remove("editing");
  updateTitleBackground();
}

function bindDoc(state) {
  undo?.destroy();
  doc?.destroy();

  doc = openDoc(state);
  undo = new Y.UndoManager(doc.getText("text"), {
    trackedOrigins: new Set(["local"]),
    captureTimeout: 500,
  });

  $("editor").value = textOf(doc);
  updateTitleBackground();
  $("editor").disabled = false;

  for (const name of ["undo", "redo", "history", "trash-note", "pin-note"])
    $(name).disabled = false;

  $("pin-note").setAttribute("aria-pressed", String(pinned(doc)));
  $("trash-note").textContent = trashed(doc) ? "Restore" : "Trash";
  showDeletionAction(trashed(doc));
}

async function select(id, { reveal = true } = {}) {
  await flushSaves();

  const note = await db("get", id);
  if (!note) return;

  current = id;
  bindDoc(note.state);
  updateDetailTime(note.updated);
  if (reveal) document.body.classList.add("editing");
  indicate("save-status", "Saved", "ready");

  for (const button of $("notes").children)
    button.setAttribute("aria-current", String(button.dataset.id === id));
}

async function create(text = `${$("search").value}\n\n`) {
  await flushSaves();

  const next = openDoc();
  replaceText(next, text);

  const id = uuid();
  await db("save", { id, state: snapshot(next) });
  next.destroy();

  noteList.reset();
  await refresh();
  await select(id);

  $("editor").focus();
  $("editor").setSelectionRange(text.length, text.length);
}

async function receiveGate(fn) {
  while (composing) await new Promise((resolve) => setTimeout(resolve, 50));

  return exclusive(async () => {
    $("editor").readOnly = true;
    await flushSaves();

    try {
      await fn();
    } finally {
      $("editor").readOnly = false;
    }
  });
}

async function afterReceive() {
  if (current) {
    const note = await db("get", current);
    if (!note) clearSelection();
    else updateDetailTime(note.updated);

    if (note && note.state !== snapshot(doc)) {
      const text = doc.getText("text");
      const start = Y.createRelativePositionFromTypeIndex(
        text,
        $("editor").selectionStart,
      );
      const end = Y.createRelativePositionFromTypeIndex(
        text,
        $("editor").selectionEnd,
      );

      const remote = openDoc(note.state);
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(remote), "remote");
      remote.destroy();

      $("editor").value = textOf(doc);
      updateTitleBackground();

      const a = Y.createAbsolutePositionFromRelativePosition(start, doc),
        b = Y.createAbsolutePositionFromRelativePosition(end, doc);
      if (a && b) $("editor").setSelectionRange(a.index, b.index);

      $("pin-note").setAttribute("aria-pressed", String(pinned(doc)));
      $("trash-note").textContent = trashed(doc) ? "Restore" : "Trash";
      showDeletionAction(trashed(doc));
    }
  }

  await refresh();
}

async function runSync(options = { force: true }) {
  await flushSaves();
  if (!sync?.key) return;
  if (!navigator.onLine) {
    status("Sync ready offline");
    return;
  }

  await sync.run(receiveGate, afterReceive, options);
}

function installHandlers() {
  updateTitleBackground = installTitleBackground($("editor"));
  installLayout(updateTitleBackground);

  noteList = installNoteList({
    db,
    getCurrent: () => current,
    select,
    create,
    exclusive,
    error,
  });

  installHistory({
    db,
    getCurrent: () => current,
    getDoc: () => doc,
    flushSaves,
    persist,
    refresh,
    create,
    exclusive,
    updateTitleBackground,
    error,
  });

  installNavigation({
    getCurrent: () => current,
    isComposing: () => composing,
    updateTitleBackground,
    refresh,
    create,
    select,
    exclusive,
    error,
  });

  installArchives({ db, flushSaves, refresh, exclusive, error });
  installSettings({ db, sync, runSync, flushSaves, status, error });
  installDeletion({
    db,
    getCurrent: () => current,
    isSyncing: () => sync.busy,
    flushSaves,
    clearSelection,
    refresh,
    exclusive,
    runSync,
    error,
  });

  $("back").onclick = () => {
    document.body.classList.remove("editing");
    refresh().catch(error);
  };

  $("editor").onbeforeinput = (event) => {
    beforeInput = {
      start: $("editor").selectionStart,
      end: $("editor").selectionEnd,
      type: event.inputType,
    };
  };

  $("editor").oncompositionstart = () => {
    composing = true;
    compositionStart = {
      text: textOf(doc),
      start: $("editor").selectionStart,
      end: $("editor").selectionEnd,
    };
  };

  $("editor").oncompositionend = () => {
    const op = inputOperation(
      compositionStart.text,
      $("editor").value,
      compositionStart,
      "insertCompositionText",
    );

    editText(doc, op);
    composing = false;
    compositionStart = null;

    persist();
    refresh().catch(error);
  };

  $("editor").oninput = () => {
    if (composing) return;

    try {
      editText(
        doc,
        inputOperation(
          textOf(doc),
          $("editor").value,
          beforeInput,
          beforeInput?.type,
        ),
      );

      beforeInput = null;
      persist();
    } catch (e) {
      error(e);
      $("editor").value = textOf(doc);
      updateTitleBackground();
    }
  };

  for (const name of ["undo", "redo"])
    $(name).onclick = () => {
      if (!doc) return;

      undo[name]();
      $("editor").value = textOf(doc);
      updateTitleBackground();

      persist();
    };

  $("editor").onkeydown = (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      undo[event.shiftKey ? "redo" : "undo"]();
      $("editor").value = textOf(doc);
      updateTitleBackground();
      persist();
    }
  };

  $("pin-note").onclick = () =>
    exclusive(async () => {
      if (!doc) return;

      setPinned(doc, !pinned(doc));
      $("pin-note").setAttribute("aria-pressed", String(pinned(doc)));
      persist();
      await flushSaves();
      await refresh();
    });

  $("trash-note").onclick = () =>
    exclusive(async () => {
      setTrash(doc, !trashed(doc));
      await persist();

      $("pin-note").setAttribute("aria-pressed", String(pinned(doc)));
      $("trash-note").textContent = trashed(doc) ? "Restore" : "Trash";
      showDeletionAction(trashed(doc));
      await refresh();
    });

  window.addEventListener("online", () =>
    runSync({ remote: true }).catch(error),
  );

  window.addEventListener("beforeunload", (event) => {
    if (pendingSaves) {
      event.preventDefault();
      event.returnValue = "";
    }
  });

  document.addEventListener("visibilitychange", () => {
    runSync({ remote: true, force: !document.hidden }).catch(error);
  });

  window.addEventListener("pagehide", () => flushSaves().catch(error));

  $("update").onclick = async () => {
    if (pendingSaves || composing) return;

    await flushSaves();
    registered?.waiting?.postMessage("activate");
  };
}

async function start() {
  if (!navigator.locks || !navigator.storage?.getDirectory)
    throw Error(
      "Persistent SQLite requires a current browser with OPFS and Web Locks. Private browsing may not work.",
    );

  await navigator.locks.request(
    "sticky-database",
    { ifAvailable: true },
    async (lock) => {
      if (!lock)
        throw Error(
          "Sticky is already open in another tab. Return to that tab or close it and reload here.",
        );

      worker = new Worker(new URL("./worker.js", import.meta.url), {
        type: "module",
      });

      worker.onmessage = ({ data }) => {
        const request = requests.get(data.id);
        if (!request) return;

        requests.delete(data.id);
        data.error
          ? request.reject(Error(data.error))
          : request.resolve(data.result);
      };

      worker.onerror = (event) => {
        for (const request of requests.values())
          request.reject(
            Error(
              event.message || "Database worker failed. Reload before editing.",
            ),
          );

        requests.clear();
        $("editor").readOnly = true;
        error(
          Error(
            "Database worker failed. Unsaved text remains in the editor; copy it before reloading.",
          ),
        );
      };

      await db("init");
      sync = new Sync(db, status);
      installHandlers();
      $("editor").value = "";
      await refresh();

      const firstNote = $("notes").firstElementChild;
      if (firstNote) await select(firstNote.dataset.id, { reveal: false });

      setInterval(updateNoteTimes, 60000);

      const connection = await db("setting", { key: "connection" });
      status(connection ? "Sync locked" : "Not configured");

      const passphrase = await db("setting", { key: "passphrase" });
      if (connection && passphrase) {
        try {
          await sync.offlineUnlock(passphrase);
          if (!navigator.onLine) status("Sync ready offline");
          await runSync();
        } catch (failure) {
          status(`Sync stopped: ${failure.message}`);
          error(failure);
        }
      }

      if ("serviceWorker" in navigator) {
        try {
          registered = await navigator.serviceWorker.register("./sw.js");

          const update = () => {
            if (registered.waiting && navigator.serviceWorker.controller)
              $("update").hidden = false;
          };

          update();
          registered.addEventListener("updatefound", () =>
            registered.installing?.addEventListener("statechange", update),
          );
          navigator.serviceWorker.addEventListener("controllerchange", () => {
            if (!$("update").hidden) location.reload();
          });
        } catch {
          error(Error("Offline cache unavailable. Keep this tab open."));
        }
      }

      const schedule = () =>
        setTimeout(async () => {
          try {
            if (!document.hidden) await runSync({ remote: false });
          } catch {}
          schedule();
        }, 15000);

      schedule();

      await new Promise(() => {});
    },
  );
}

start().catch(error);
