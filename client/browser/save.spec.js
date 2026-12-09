import { test, expect } from "@playwright/test";

test("typing saves once after idle without changing status text", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.saveWrites = 0;
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      if (message.method === "save") window.saveWrites++;
      return send.call(this, message, ...rest);
    };
  });
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("Not configured");
  await page.locator("#create").click();
  await expect(page.locator("#editor")).toBeEnabled();
  await expect(page.locator("#save-status")).toHaveAttribute(
    "data-state",
    "ready",
  );
  await page.evaluate(() => {
    window.saveWrites = 0;
  });
  const editor = page.locator("#editor");
  await editor.pressSequentially("Typing a note", { delay: 40 });
  expect(await page.evaluate(() => window.saveWrites)).toBe(0);
  await expect(page.locator("#save-status")).toHaveText("");
  await expect(page.locator("#save-status")).toHaveAttribute(
    "data-state",
    "busy",
  );
  await expect.poll(() => page.evaluate(() => window.saveWrites)).toBe(1);
  await expect(page.locator("#save-status")).toHaveAttribute(
    "data-state",
    "ready",
  );
  await expect(page.locator("#save-status")).toHaveText("");
  await editor.pressSequentially(" more");
  await page.locator("#create").click();
  await expect.poll(() => page.evaluate(() => window.saveWrites)).toBe(3);
  await page.locator(".note").filter({ hasText: "Typing a note more" }).click();
  await expect(editor).toHaveValue("Typing a note more");
});
