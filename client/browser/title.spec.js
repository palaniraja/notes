import { test, expect } from "@playwright/test";

test("title background follows wrapping and scrolling without replacing the textarea", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("Not configured");
  await page.locator("#create").click();
  const editor = page.locator("#editor");
  const metrics = () =>
    editor.evaluate((element) => ({
      height: parseFloat(element.style.getPropertyValue("--title-height")),
      top: parseFloat(element.style.getPropertyValue("--title-top")),
      line: parseFloat(getComputedStyle(element).lineHeight),
      padding: parseFloat(getComputedStyle(element).paddingTop),
      scroll: element.scrollTop,
    }));
  await editor.fill("Short title\n" + "Body line\n".repeat(100));
  await expect
    .poll(async () => (await metrics()).height)
    .toBeCloseTo((await metrics()).line + (await metrics()).padding, 0);
  await editor.fill("A long title with spaces ".repeat(12) + "\nBody");
  await expect
    .poll(async () => (await metrics()).height)
    .toBeGreaterThan((await metrics()).line);
  const wide = (await metrics()).height;
  await page.setViewportSize({ width: 800, height: 700 });
  await expect.poll(async () => (await metrics()).height).toBeGreaterThan(wide);
  await editor.fill("Short title\n" + "Body line\n".repeat(100));
  await editor.evaluate((element) => {
    element.scrollTop = 160;
    element.dispatchEvent(new Event("scroll"));
  });
  await expect
    .poll(async () => {
      const m = await metrics();
      return Math.abs(m.top + m.scroll);
    })
    .toBeLessThan(1);
  await editor.evaluate((element) => {
    element.scrollTop = 0;
    element.focus();
    element.setSelectionRange(5, 5);
  });
  await page.keyboard.insertText(" edited");
  await expect(editor).toHaveValue(/^Short edited title\n/);
  await expect(page.locator("#save-status")).toHaveAttribute(
    "data-state",
    "ready",
  );
  expect(
    await editor.evaluate(
      (element) =>
        element instanceof HTMLTextAreaElement && !element.isContentEditable,
    ),
  ).toBe(true);
});
