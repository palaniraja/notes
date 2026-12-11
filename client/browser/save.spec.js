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
  const saveSymbol = () =>
    page
      .locator("#save-status")
      .evaluate((element) => getComputedStyle(element, "::before").content);
  expect(await saveSymbol()).toBe('"✓"');
  const symbolBoxes = await page.locator("#save-status").evaluate((element) => {
    const original = element.dataset.state;
    const boxes = ["ready", "busy", "error"].map((state) => {
      element.dataset.state = state;
      const style = getComputedStyle(element, "::before");
      const box = element.getBoundingClientRect();
      return [style.width, style.height, box.width, box.height];
    });
    element.dataset.state = original;
    return boxes;
  });
  expect(symbolBoxes[1]).toEqual(symbolBoxes[0]);
  expect(symbolBoxes[2]).toEqual(symbolBoxes[0]);
  expect(
    await page
      .locator("#sync")
      .evaluate((element) => getComputedStyle(element, "::before").content),
  ).toBe('"●"');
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
  await expect(editor).toHaveValue("\n\nTyping a note more");
});
