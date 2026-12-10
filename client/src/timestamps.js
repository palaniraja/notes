const $ = (id) => document.getElementById(id);

const relativeTime = new Intl.RelativeTimeFormat(undefined, {
  numeric: "auto",
});

export function updateNoteTimes() {
  const now = Date.now();

  for (const time of document.querySelectorAll(
    "#notes time, #last-backup[datetime]",
  )) {
    const seconds = Math.round((Date.parse(time.dateTime) - now) / 1000);
    const [unit, size, suffix] = [
      ["year", 31536000, "y"],
      ["month", 2592000, "M"],
      ["day", 86400, "d"],
      ["hour", 3600, "h"],
      ["minute", 60, "m"],
    ].find(([, size]) => Math.abs(seconds) >= size) || ["second", 1, "s"];

    const value = Math.trunc(seconds / size);

    time.textContent =
      seconds > 0
        ? `in ${value}${suffix}`
        : `${Math.abs(value)}${suffix}${time.closest("#notes") ? "" : " ago"}`;
    time.setAttribute("aria-label", relativeTime.format(value, unit));
  }
}

export function updateDetailTime(updated) {
  const time = $("note-updated");
  time.dateTime = updated;
  time.textContent = new Date(updated).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  time.title = `Last updated: ${time.textContent}`;
  time.setAttribute("aria-label", time.title);
}
