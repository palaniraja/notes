import { updateNoteTimes } from "./timestamps.js";

const $ = (id) => document.getElementById(id);

export function installNoteList({
  db,
  getCurrent,
  select,
  create,
  exclusive,
  error,
}) {
  let trashView = false;
  let pinsView = false;
  let offset = 0;
  let refreshID = 0;
  let loading = false;
  let hasMore = false;

  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting) && hasMore && !loading)
        refresh(true).catch(error);
    },
    { root: $("sidebar"), rootMargin: "300px" },
  );

  async function refresh(append = false) {
    if (append && (loading || !hasMore)) return;

    const id = ++refreshID;
    if (!append) offset = 0;
    loading = true;
    observer.disconnect();

    try {
      const rows = await db("list", {
        query: $("search").value,
        trash: trashView,
        pins: pinsView,
        offset,
      });

      if (id !== refreshID) return;
      if (!append) $("notes").replaceChildren();

      for (const note of rows) {
        const button = document.createElement("button");
        button.className = note.trash ? "note trashed" : "note";
        button.dataset.id = note.id;
        button.setAttribute("role", "listitem");
        button.setAttribute("aria-current", String(note.id === getCurrent()));

        const title = document.createElement("strong");
        title.textContent = note.title;
        title.title = note.title;

        const preview = document.createElement("small");
        preview.textContent = note.preview.replace(/\n/g, " ").trim();
        preview.title = note.preview;

        const time = document.createElement("time");
        time.dateTime = note.updated;
        time.title = `Last updated: ${new Date(note.updated).toLocaleString()}`;

        button.append(title, preview, time);
        button.onclick = () => exclusive(() => select(note.id));
        $("notes").append(button);
      }

      updateNoteTimes();
      offset += rows.length;
      hasMore = rows.length === 100;

      const stats = await db("stats");
      if (id !== refreshID) return;

      $("toggle-trash").textContent = `Trash (${stats.trash.toLocaleString()})`;
      $("toggle-pins").textContent = `Pins (${stats.pins.toLocaleString()})`;
      $("count").textContent = `${stats.notes.toLocaleString()} total`;

      if (hasMore) observer.observe($("notes").lastElementChild);
    } finally {
      if (id === refreshID) loading = false;
    }
  }

  function reset() {
    $("search").value = "";
    trashView = false;
    pinsView = false;
    $("toggle-trash").setAttribute("aria-pressed", "false");
    $("all-notes").hidden = true;
    $("toggle-pins").setAttribute("aria-pressed", "false");
  }

  $("create").onclick = () => exclusive(() => create());

  $("toggle-trash").onclick = () => {
    trashView = true;
    pinsView = false;
    $("search").value = "";
    $("all-notes").hidden = false;
    $("settings-dialog").close();
    document.body.classList.remove("editing", "zen");
    $("zen").setAttribute("aria-pressed", "false");
    $("toggle-pins").setAttribute("aria-pressed", "false");
    $("toggle-trash").setAttribute("aria-pressed", String(trashView));
    refresh().catch(error);
  };

  $("toggle-pins").onclick = () => {
    pinsView = !pinsView;
    trashView = false;
    $("all-notes").hidden = true;
    $("toggle-trash").setAttribute("aria-pressed", "false");
    $("toggle-pins").setAttribute("aria-pressed", String(pinsView));
    refresh().catch(error);
  };

  $("all-notes").onclick = () => {
    reset();
    refresh().catch(error);
  };

  return { refresh, reset };
}
