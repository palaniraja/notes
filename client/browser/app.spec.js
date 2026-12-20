import { test, expect } from "@playwright/test";
import { createArchive } from "../src/archive.js";

test("new notes start on line three and previews omit separator whitespace", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("Not configured");
  const search = page.locator("#search"),
    editor = page.locator("#editor");

  for (const title of ["", "Button title", "Enter title"]) {
    await search.fill(title);
    if (title === "Enter title") await search.press("Enter");
    else await page.locator("#create").click();

    const text = `${title}\n\n`;
    await expect(editor).toHaveValue(text);
    await expect(editor).toBeFocused();
    expect(
      await editor.evaluate((input) => [
        input.selectionStart,
        input.selectionEnd,
      ]),
    ).toEqual([text.length, text.length]);
  }

  await editor.pressSequentially("Preview body");
  const preview = page.locator('.note[aria-current="true"] small');
  await expect(preview).toHaveText("Preview body");
  expect(await preview.textContent()).toBe("Preview body");
});

test("pin toggle, Pins filter and keyboard shortcut help", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("Not configured");
  const pin = page.locator("#pin-note"),
    pins = page.locator("#toggle-pins"),
    editor = page.locator("#editor");
  await expect(pin).toBeDisabled();
  await page.locator("#search").fill("Pinned note");
  await page.locator("#create").click();
  await pin.click();
  await expect(pin).toHaveAttribute("aria-pressed", "true");
  await expect(pins).toHaveText("Pins (1)");
  await page.reload();
  await expect(pin).toHaveAttribute("aria-pressed", "true");
  await page.locator("#search").fill("Ordinary note");
  await page.locator("#create").click();
  await expect(pin).toHaveAttribute("aria-pressed", "false");
  await pins.click();
  await expect(page.locator(".note strong")).toHaveText(["Pinned note"]);
  await page.locator("#search").fill("Ordinary");
  await expect(page.locator(".note")).toHaveCount(0);
  await page.locator("#search").fill("");
  await page.locator(".note").click();
  await editor.press("Control+Shift+p");
  await expect(pin).toHaveAttribute("aria-pressed", "false");
  await expect(pins).toHaveText("Pins (0)");
  await expect(page.locator(".note")).toHaveCount(0);
  await editor.press("Meta+Shift+p");
  await expect(pins).toHaveText("Pins (1)");
  await expect(editor).toHaveValue("Pinned note\n\n");
  await expect(editor).toBeFocused();
  await page.locator("#trash-note").click();
  await expect(pins).toHaveText("Pins (0)");
  await page.locator("#settings").click();
  await page.locator("#toggle-trash").click();
  await expect(pins).toHaveAttribute("aria-pressed", "false");
  await page.locator(".note").click();
  await page.locator("#trash-note").click();
  await expect(pins).toHaveText("Pins (1)");

  await editor.focus();
  await editor.dispatchEvent("keydown", {
    key: "P",
    ctrlKey: true,
    shiftKey: true,
    isComposing: true,
  });
  await expect(pin).toHaveAttribute("aria-pressed", "true");
  await editor.press("Control+/");
  const help = page.locator("#shortcuts-dialog");
  await expect(help).toBeVisible();
  await expect(help).toContainText("⌘/Ctrl Shift P");
  await page.keyboard.press("Control+Shift+p");
  await expect(pin).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await expect(editor).toBeFocused();
  await page.locator("#settings").click();
  await page.locator("#show-shortcuts").click();
  await expect(help).toBeVisible();
  await help.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator("#settings-dialog")).toBeVisible();
  await expect(page.locator("#show-shortcuts")).toBeFocused();
});

test("note list loads more automatically when scrolling", async ({ page }) => {
  const notes = Array.from({ length: 205 }, (_, index) => ({
    id: String(index),
    title: `Paged note ${index}`,
    text: `Paged note ${index}`,
    trash: false,
    updated: new Date().toISOString(),
  }));
  const bytes = createArchive({ notes, versions: [] });

  await page.goto("/");
  await expect(page.locator("#status")).toContainText("Not configured");
  await page.locator("#settings").click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("#import").setInputFiles({
    name: "pagination.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(bytes),
  });
  await expect(page.locator("#archive-status")).toContainText(
    "Imported 205/205",
  );
  await page
    .getByRole("button", { name: "Close", exact: true })
    .first()
    .click();

  const rows = page.locator(".note");
  await expect(rows).toHaveCount(100);
  await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);
  await rows.last().scrollIntoViewIfNeeded();
  await expect(rows).toHaveCount(200);
  await rows.last().scrollIntoViewIfNeeded();
  await expect(rows).toHaveCount(205);
  expect(
    new Set(
      await rows.evaluateAll((items) => items.map((item) => item.dataset.id)),
    ).size,
  ).toBe(205);

  await page.locator("#search").fill("Paged note 204");
  await expect(rows).toHaveCount(1);
  await expect(rows.locator("strong")).toHaveText("Paged note 204");
  await page.locator("#search").fill("");
  await expect(rows).toHaveCount(100);
  await rows.last().scrollIntoViewIfNeeded();
  await expect(rows).toHaveCount(200);
});

test("SQLite survives reload, search works, second tab is excluded, app opens offline", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("Not configured");
  await page.locator("#search").fill("Persistent title");
  await page.locator("#create").click();
  await page.locator("#editor").fill("Persistent title\nsearchable body");
  await expect(page.locator("#save-status")).toHaveAttribute(
    "data-state",
    "ready",
  );
  await expect(page.locator("#save-status")).toHaveAttribute(
    "data-state",
    "ready",
  );
  await expect(page.locator("#save-status")).toHaveAttribute(
    "title",
    /Saved on this device/,
  );
  const preview = page.locator(".note small");
  await expect(preview).toHaveText("searchable body");
  await expect(preview).toBeVisible();

  const titleBox = await page.locator(".note strong").boundingBox();
  const previewBox = await preview.boundingBox();
  const rowBox = await page.locator(".note").boundingBox();
  expect(previewBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height);
  expect(previewBox.y + previewBox.height).toBeLessThanOrEqual(
    rowBox.y + rowBox.height,
  );

  const separator = page.getByRole("separator", { name: "Resize note list" });
  await separator.focus();
  await separator.press("ArrowRight");
  await expect(separator).toHaveAttribute("aria-valuenow", "340");
  await page.reload();
  await expect(page.locator("#status")).toContainText("Not configured");
  await expect(page.locator(".note").first()).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(page.locator("#save-status")).toHaveText("");
  await expect(page.locator("#save-status")).toHaveAttribute(
    "data-state",
    "ready",
  );
  await expect(page.locator("#editor")).toHaveValue(
    "Persistent title\nsearchable body",
  );
  await expect(page.locator("#editor")).toBeEnabled();
  await page.locator("#search").fill("searcha");
  await expect(page.locator(".note")).toHaveCount(1);
  await page.locator(".note").click();
  await expect(page.locator("#editor")).toHaveValue(
    "Persistent title\nsearchable body",
  );
  const second = await context.newPage();
  await second.goto("/");
  await expect(second.locator("#error")).toContainText("already open");
  await second.close();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#status")).toContainText("Not configured");
  await expect(page.locator(".note")).toHaveAttribute("aria-current", "true");
  await expect(page.locator("#save-status")).toHaveText("");
  await expect(page.locator("#editor")).toHaveValue(
    "Persistent title\nsearchable body",
  );
});

test("service worker rejects captive portal responses and serves cached assets offline", async ({
  page,
  context,
}) => {
  // Load the app online first so the SW installs and caches real assets.
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });

  // Simulate a captive portal: intercept every request and return a fake
  // HTML page with a 200 status. The SW must not cache this.
  const portalHTML = "<html><body>Log in to Wi-Fi</body></html>";
  await context.route("**/*", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: portalHTML }),
  );

  // Reload. The SW fetch handler should reject the portal response (hash
  // mismatch) and fall back to the cached version instead.
  await page.reload();
  await expect(page.locator("#status")).toContainText("Not configured");
  await expect(page.locator("#editor")).toBeEnabled();

  // Now go truly offline. The cached assets should still serve.
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#status")).toContainText("Not configured");
  await expect(page.locator("#editor")).toBeEnabled();
});

test("service worker handles DNS errors gracefully and serves cached content", async ({
  page,
  context,
}) => {
  // Load the app online first so the SW installs and caches real assets.
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });

  // Simulate a DNS error: abort all requests as if the domain doesn't exist.
  await context.route("**/*", (route) => route.abort("dns"));

  // Reload. The SW should detect the DNS failure and serve cached content.
  await page.reload();
  await expect(page.locator("#status")).toContainText("Not configured");
  await expect(page.locator("#editor")).toBeEnabled();

  // Verify that the app is still functional offline.
  await page.locator("#search").fill("offline test");
  await page.locator("#create").click();
  await page
    .locator("#editor")
    .fill("Offline test note\nThis should work offline");
  await expect(page.locator("#save-status")).toHaveAttribute(
    "data-state",
    "ready",
  );
});

test("service worker handles dead wifi and serves cached content after reconnecting", async ({
  page,
  context,
}) => {
  // Load the app online first so the SW installs and caches real assets.
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });

  // Create a note while online.
  await page.locator("#search").fill("online note");
  await page.locator("#create").click();
  await page.locator("#editor").fill("Online note\nCreated before wifi died");
  await expect(page.locator("#save-status")).toHaveAttribute(
    "data-state",
    "ready",
  );

  // Simulate dead wifi: go offline.
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#status")).toContainText("Not configured");
  await expect(page.locator(".note").first()).toHaveAttribute(
    "aria-current",
    "true",
  );

  // Reconnect and verify the app syncs.
  await context.setOffline(false);
  await page.reload();
  await expect(page.locator("#status")).toContainText("Not configured");
  await expect(page.locator(".note").first()).toHaveAttribute(
    "aria-current",
    "true",
  );
});

test("service worker times out on unresponsive wifi and falls back to cache", async ({
  page,
  context,
}) => {
  // Load the app online first so the SW installs and caches real assets.
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });

  // Simulate unresponsive wifi: delay all requests by 15 seconds (longer
  // than the 10-second AbortSignal.timeout in sw.js). The SW should time
  // out and serve cached content instead of hanging.
  await context.route("**/*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 15000));
    route.fulfill({ status: 200, body: "Delayed response" });
  });

  // Reload. The SW should time out after 10 seconds and serve cached content.
  await page.reload();
  await expect(page.locator("#status")).toContainText("Not configured");
  await expect(page.locator("#editor")).toBeEnabled();

  // Verify the app is functional.
  await page.locator("#search").fill("timeout test");
  await page.locator("#create").click();
  await page
    .locator("#editor")
    .fill("Timeout test note\nShould work despite slow network");
  await expect(page.locator("#save-status")).toHaveAttribute(
    "data-state",
    "ready",
  );
});

test("Settings Trash shows deleted notes and All notes returns to active notes", async ({
  page,
}) => {
  await page.goto("/");
  const trash = page.locator("#toggle-trash");
  await expect(trash).toHaveText("Trash (0)");
  await expect(page.locator("#count")).toHaveText("0 total");
  await page.locator("#search").fill("Trash presentation");
  await page.locator("#create").click();
  await page.locator("#editor").fill("Trash presentation\nNote body");
  await page.locator("#trash-note").click();
  await expect(trash).toHaveText("Trash (1)");
  await expect(page.locator("#count")).toHaveText("1 total");
  await expect(page.locator(".note")).toHaveCount(0);
  await page.locator("#settings").click();
  await trash.click();
  await expect(page.locator("#settings-dialog")).toBeHidden();
  await expect(trash).toHaveAttribute("aria-pressed", "true");
  const note = page.locator(".note.trashed");
  await expect(note).toHaveCount(1);
  await expect(note.locator("strong")).toHaveCSS("font-style", "italic");
  await page.locator("#all-notes").click();
  await page.locator("#search").fill("OTE BO");
  await expect(note).toHaveCount(1);
  await page.locator("#settings").click();
  await trash.click();
  await expect(note).toHaveCount(1);
  await page.locator("#search").fill("");
  await note.click();
  await page.locator("#trash-note").click();
  await expect(trash).toHaveText("Trash (0)");
  await expect(page.locator(".note")).toHaveCount(0);
  await page.locator("#all-notes").click();
  await expect(page.locator(".note")).toHaveCount(1);
  await expect(page.locator(".note")).not.toHaveClass(/trashed/);
  await expect(page.locator("#count")).toHaveText("1 total");
});

test("note list shows relative update time with an exact timestamp", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("Not configured");
  await page.locator("#search").fill("Timestamp note");
  await page.locator("#create").click();
  const time = page.locator(".note time");
  await expect(time).toHaveText(/^\d+s$/);
  await expect(time).toHaveAttribute("datetime", /T/);
  await expect(time).toHaveAttribute("title", /^Last updated: .+/);
  await expect(time).toHaveCSS("font-style", "italic");
  const titleBox = await page.locator(".note strong").boundingBox();
  const timeBox = await time.boundingBox();
  const rowBox = await page.locator(".note").boundingBox();
  expect(timeBox.x).toBeGreaterThanOrEqual(titleBox.x + titleBox.width);
  expect(Math.abs(timeBox.y - titleBox.y)).toBeLessThan(8);
  expect(rowBox.height).toBeLessThan(45);
  const detailTime = page.locator("#note-updated");
  await expect(detailTime).toHaveText(
    /[A-Za-z]{3} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M/,
  );
  await expect(detailTime).toHaveAttribute(
    "datetime",
    await time.getAttribute("datetime"),
  );
  const originalTimestamp = await detailTime.getAttribute("datetime");
  await page.locator("#editor").fill("Timestamp note\nUpdated body");
  await page.clock.fastForward(1000);
  await expect(page.locator(".note small")).toHaveText("Updated body");
  await expect(detailTime).not.toHaveAttribute("datetime", originalTimestamp);
  await expect(detailTime).toHaveAttribute(
    "datetime",
    await time.getAttribute("datetime"),
  );
  await expect(time).toHaveText(/^\d+s$/);
  await page.clock.fastForward(5 * 60000);
  await expect(time).toHaveText("5m");
  await expect(time).toHaveAttribute("aria-label", "5 minutes ago");
  for (const [days, label] of [
    [31, "1M"],
    [366, "1y"],
  ]) {
    const updated = await time.getAttribute("datetime");
    await page.clock.setSystemTime(
      new Date(Date.parse(updated) + days * 86400000),
    );
    await page.clock.fastForward(60000);
    await expect(time).toHaveText(label);
  }
});

test("desktop Zen toggle hides the list and preserves the editor", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("Not configured");
  await page.locator("#search").fill("Zen note");
  await page.locator("#create").click();
  const zen = page.getByRole("button", { name: "Zen", exact: true });
  const headerBefore = await page.locator("header").boundingBox();
  const zenBefore = await zen.boundingBox();

  await zen.click();
  await expect(zen).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#sidebar")).toBeHidden();
  await expect(page.locator("#resize-sidebar")).toBeHidden();
  await expect(page.locator("#editor")).toHaveValue("Zen note\n\n");
  await expect(zen).toHaveCSS("opacity", "0.5");
  expect(await page.locator("header").boundingBox()).toEqual(headerBefore);
  const zenAfter = await zen.boundingBox();
  expect(zenAfter.y).toBe(zenBefore.y);
  expect(zenAfter.x).toBe(zenBefore.x);

  for (const id of [
    "undo",
    "redo",
    "history",
    "trash-note",
    "sync",
    "settings",
  ])
    await expect(page.locator(`#${id}`)).toBeHidden();

  await zen.click();
  await expect(zen).toHaveAttribute("aria-pressed", "false");
  await expect(zen).toHaveCSS("opacity", "1");

  for (const id of [
    "undo",
    "redo",
    "history",
    "trash-note",
    "sync",
    "settings",
  ])
    await expect(page.locator(`#${id}`)).toBeVisible();

  await expect(page.locator("#sidebar")).toBeVisible();
  await expect(page.locator("#resize-sidebar")).toBeVisible();

  const editor = page.locator("#editor");
  await editor.focus();
  await editor.press("Control+Shift+Enter");
  await expect(zen).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#sidebar")).toBeHidden();
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue("Zen note\n\n");
  await editor.press("Meta+Shift+Enter");
  await expect(zen).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#sidebar")).toBeVisible();
  await expect(editor).toHaveValue("Zen note\n\n");

  await editor.dispatchEvent("keydown", {
    key: "Enter",
    ctrlKey: true,
    shiftKey: true,
    isComposing: true,
  });
  await expect(zen).toHaveAttribute("aria-pressed", "false");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(zen).toBeHidden();
  await editor.press("Control+Shift+Enter");
  await expect(page.locator("#zen")).toHaveAttribute("aria-pressed", "false");
});

test("keyboard shortcuts move between search, results and editor", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("Not configured");
  const search = page.locator("#search"),
    editor = page.locator("#editor");
  for (const title of ["Keyboard one", "Keyboard two"]) {
    await search.fill(title);
    await page.locator("#create").click();
    await expect(editor).toHaveValue(`${title}\n\n`);
  }
  await page.locator("#zen").click();
  await editor.press("Control+k");
  await expect(search).toBeFocused();
  await expect(page.locator("#sidebar")).toBeVisible();
  await search.fill("Keyboard");
  await search.press("ArrowDown");
  const notes = page.locator(".note");
  await expect(notes).toHaveCount(2);
  await expect(notes.nth(0)).toBeFocused();
  await notes.nth(0).press("ArrowDown");
  await expect(notes.nth(1)).toBeFocused();
  await notes.nth(1).press("ArrowUp");
  await expect(notes.nth(0)).toBeFocused();
  const title = await notes.nth(0).locator("strong").textContent();
  await notes.nth(0).press("Enter");
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue(`${title}\n\n`);
  await editor.press("Escape");
  await expect(search).toBeFocused();
  expect(
    await search.evaluate((input) => [
      input.selectionStart,
      input.selectionEnd,
    ]),
  ).toEqual([0, 8]);
  await search.press("Control+Enter");
  await expect(editor).toBeFocused();
  await expect(notes).toHaveCount(2);
  await editor.press("Meta+k");
  await expect(search).toBeFocused();
  await page.locator("#settings").click();
  const dialog = page.locator("#settings-dialog");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.keyboard.press("Control+Shift+Enter");
  await expect(page.locator("#zen")).toHaveAttribute("aria-pressed", "false");
  expect(
    await dialog.evaluate((element) =>
      element.contains(document.activeElement),
    ),
  ).toBe(true);
});
