import { test, expect } from "@playwright/test";

test("settings has a top close button, build version and separate sections", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("Not configured");
  await page.locator("#settings").click();
  const dialog = page.locator("#settings-dialog");
  await expect(
    dialog.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("heading", { name: "Sync", exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("heading", { name: "Archives", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#build-version")).toHaveText(
    /^.+-\d+-[a-z0-9]{4,}(?:-dirty)?$/,
  );
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  expect((await close.boundingBox()).y).toBeLessThan(
    (await dialog.locator("h2").boundingBox()).y,
  );
  await close.click();
  await expect(dialog).not.toBeVisible();
});
