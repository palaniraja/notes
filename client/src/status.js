const $ = (id) => document.getElementById(id);

export function error(error) {
  $("error").textContent = error.message || String(error);
  $("error").hidden = false;
  $("error").dataset.sync = String(
    $("status").textContent.startsWith("Sync stopped"),
  );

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
      ? "Sync unlocked offline. Will retry when online."
      : value.includes("locked")
        ? "Sync locked. Enter your passphrase to resume."
        : value === "Not configured"
          ? "Not configured. Enter your server, token, and passphrase."
          : state === "ready"
            ? `${value}. Automatic sync enabled.`
            : state === "error"
              ? `${value} Local notes remain available.`
              : "Syncing encrypted changes…";

  if (state === "ready" && $("error").dataset.sync === "true")
    $("error").hidden = true;

  indicate("status", explanation, state);
  $("status").title = explanation;
  $("sync").dataset.state = state;
  $("sync").title = explanation;
  $("sync").setAttribute("aria-label", `Sync: ${explanation}`);
}
