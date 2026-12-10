const $ = (id) => document.getElementById(id);

export function error(error) {
  $("error").textContent = error.message || String(error);
  $("error").hidden = false;

  if ($("status").dataset.state !== "error")
    indicate("status", `Error: ${error.message || String(error)}`, "error");
}

export function indicate(id, value, state) {
  $(id).textContent = id === "save-status" && state !== "error" ? "" : value;
  $(id).setAttribute("aria-label", value);
  $(id).dataset.state = state;

  $(id).title =
    id === "save-status" && state === "ready"
      ? "Saved on this device; see Settings for sync status"
      : id === "save-status" && state === "busy"
        ? "Saving changes on this device"
        : value;
}

export function status(value) {
  const state = value.startsWith("Sync stopped")
    ? "error"
    : value.startsWith("Synced")
      ? "ready"
      : "busy";

  const explanation =
    value === "Sync ready offline"
      ? "Sync unlocked offline. Local notes remain available. Sync resumes when the connection returns."
      : value.includes("locked")
        ? "Sync locked. Enter your vault passphrase below to resume sync. Successful unlock saves the passphrase on this device until you select Lock sync. Local notes remain readable and editable."
        : value === "Not configured"
          ? "Not configured. Enter a server URL, access token and strong vault passphrase below to set up encrypted sync. Notes work locally without sync."
          : state === "ready"
            ? `${value}. All changes included in the last sync were exchanged with the server. Automatic sync runs while the app is open.`
            : state === "error"
              ? `${value} Local notes remain available. Check your connection and server settings, then retry.`
              : "Syncing. Exchanging encrypted note changes with the server; keep the app open until this finishes.";

  indicate("status", explanation, state);
  $("status").title = explanation;
  $("sync").dataset.state = state;
  $("sync").title = explanation;
  $("sync").setAttribute("aria-label", `Sync: ${explanation}`);
}
