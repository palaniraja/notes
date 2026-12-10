import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
test("plaintext ZIP export and import work through browser controls", async ({
  page,
  browser,
}) => {
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("Not configured");
  await page.locator("#search").fill("Archive title");
  await page.locator("#create").click();
  await page.locator("#editor").fill("Archive title\nportable 🙂");
  await expect(page.locator("#save-status")).toHaveAttribute(
    "data-state",
    "ready",
  );
  await page.locator("#pin-note").click();
  await expect(page.locator("#toggle-pins")).toHaveText("Pins (1)");
  await page.locator("#settings").click();
  await expect(page.locator("#last-backup")).toHaveText("Never");
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.locator("#export").click();
  await expect(page.locator("#last-backup")).toHaveText("Never");
  page.once("dialog", (dialog) => dialog.accept());
  const download = page.waitForEvent("download");
  await page.locator("#export").click();
  const file = await download;
  const bytes = await readFile(await file.path());
  const backup = page.locator("#last-backup");
  await expect(backup).toHaveAttribute("datetime", /T/);
  const exported = await backup.getAttribute("datetime");
  await page.reload();
  await expect(page.locator("#status")).toContainText("Not configured");
  await page.locator("#settings").click();
  await expect(backup).toHaveAttribute("datetime", exported);
  await expect(backup).toHaveText(/\d+s ago/);
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.locator("#export").click();
  await expect(backup).toHaveAttribute("datetime", exported);
  const context = await browser.newContext();
  const other = await context.newPage();
  await other.goto("/");
  await expect(other.locator("#status")).toContainText("Not configured");
  await other.locator("#settings").click();
  await expect(other.locator("#last-backup")).toHaveText("Never");
  other.once("dialog", (dialog) => dialog.accept());
  await other.locator("#import").setInputFiles({
    name: "archive.zip",
    mimeType: "application/zip",
    buffer: bytes,
  });
  await expect(other.locator("#archive-status")).toContainText("Imported 1/1");
  await other
    .getByRole("button", { name: "Close", exact: true })
    .first()
    .click();
  await other.locator(".note").click();
  await expect(other.locator("#pin-note")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(other.locator("#toggle-pins")).toHaveText("Pins (1)");
  await expect(other.locator("#editor")).toHaveValue(
    "Archive title\nportable 🙂",
  );
  await context.close();
});
test("small viewport uses list then detail navigation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("Not configured");
  await expect(page.locator("#sidebar")).toBeVisible();
  await expect(page.locator("#detail")).toBeHidden();
  await expect(page.locator("header")).toBeVisible();
  await page.locator("#search").fill("Phone note");
  await page.locator("#create").click();
  await expect(page.locator("#detail")).toBeVisible();
  await expect(page.locator("#sidebar")).toBeHidden();
  await expect(page.locator("header")).toBeHidden();
  await expect(page.locator("#back")).toHaveText("←");
  await expect(page.locator("#back")).toHaveAccessibleName("Back to notes");
  const toolbar = await page.evaluate(() => {
    const editor = document.getElementById("editor");
    editor.value += " changed";
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    const button = document.getElementById("undo").getBoundingClientRect();
    return {
      text: document.getElementById("save-status").textContent,
      x: button.x,
      y: button.y,
    };
  });
  expect(toolbar.text).toBe("");
  await expect(page.locator("#save-status")).toHaveAttribute(
    "data-state",
    "ready",
  );
  const button = await page.locator("#undo").boundingBox();
  expect(button.x).toBe(toolbar.x);
  expect(button.y).toBe(toolbar.y);
  await page.locator("#back").click();
  await expect(page.locator("#sidebar")).toBeVisible();
  await expect(page.locator("header")).toBeVisible();
  await expect(page.locator("#sync")).toBeVisible();
  await expect(page.locator("#settings")).toBeVisible();

  await page.reload();
  await expect(page.locator("#status")).toContainText("Not configured");
  await expect(page.locator("#sidebar")).toBeVisible();
  await expect(page.locator("#detail")).toBeHidden();
  await expect(page.locator(".note")).toHaveAttribute("aria-current", "true");
  await expect(page.locator("#save-status")).toHaveText("");
});
