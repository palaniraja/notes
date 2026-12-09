const $ = (id) => document.getElementById(id);

export function showDeletionAction(inTrash) {
  $("delete-forever").hidden = !inTrash;
}

export function installDeletion({
  db,
  getCurrent,
  isSyncing,
  flushSaves,
  clearSelection,
  refresh,
  exclusive,
  runSync,
  error,
}) {
  $("delete-forever").onclick = () =>
    exclusive(async () => {
      if (isSyncing())
        throw Error("Wait for sync to finish before permanent deletion.");

      if (
        !confirm(
          "Permanently delete this note and its history? This cannot be undone. Deletion reaches other devices when they sync. Existing backups and exported archives remain unchanged.",
        )
      )
        return;

      await flushSaves();
      await db("deleteForever", getCurrent());

      clearSelection();
      await refresh();

      return true;
    })
      .then((deleted) => deleted && runSync())
      .catch(error);
}
