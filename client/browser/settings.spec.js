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
  const checkHeading = async (popup) => {
    await expect(popup).toBeVisible();
    const heading = await popup.locator("h2").boundingBox();
    const button = await popup
      .getByRole("button", { name: "Close", exact: true })
      .boundingBox();
    expect(
      Math.abs(heading.y + heading.height / 2 - button.y - button.height / 2),
    ).toBeLessThan(2);
    expect(button.x).toBeGreaterThanOrEqual(heading.x + heading.width);
  };
  await checkHeading(dialog);
  await expect(page.locator("#sidebar #toggle-trash")).toHaveCount(0);
  await page.locator("#show-shortcuts").click();
  const help = page.locator("#shortcuts-dialog");
  const helpClose = help.getByRole("button", { name: "Close", exact: true });
  await checkHeading(help);
  await helpClose.click();
  await close.click();
  await expect(dialog).not.toBeVisible();

  await page.locator("#create").click();
  await page.locator("#history").click();
  const history = page.locator("#history-dialog");
  const historyClose = history.getByRole("button", {
    name: "Close",
    exact: true,
  });
  await checkHeading(history);
  await historyClose.click();
});
