import { replaceText, textOf } from "./model.js";

const $ = (id) => document.getElementById(id);

export function installHistory({
  db,
  getCurrent,
  getDoc,
  flushSaves,
  persist,
  refresh,
  create,
  exclusive,
  updateTitleBackground,
  error,
}) {
  async function history() {
    await flushSaves();
    const versions = await db("history", getCurrent());

    $("versions").replaceChildren();
    if (!versions.length)
      $("versions").textContent = "No concurrent merge versions for this note.";

    for (const version of versions) {
      const article = document.createElement("article"),
        label = document.createElement("strong"),
        pre = document.createElement("pre");

      label.textContent = `${version.kind} · ${new Date(version.time).toLocaleString()}${version.trash ? " · in trash" : ""}`;
      pre.textContent = version.text;

      const restore = document.createElement("button");
      restore.textContent = "Restore as new edit";
      restore.onclick = () =>
        exclusive(async () => {
          if (
            !confirm(
              "Replace current text with this version as a new synchronized edit?",
            )
          )
            return;

          replaceText(getDoc(), version.text);
          $("editor").value = textOf(getDoc());
          updateTitleBackground();

          await persist();

          $("history-dialog").close();
          await refresh();
        });

      const recover = document.createElement("button");
      recover.textContent = "Recover as new note";
      recover.onclick = () =>
        exclusive(async () => {
          await create(version.text);
          $("history-dialog").close();
        });

      article.append(label, pre, restore, recover);
      $("versions").append(article);
    }

    $("history-dialog").showModal();
  }

  $("history").onclick = () => history().catch(error);
}
