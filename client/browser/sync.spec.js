import { test, expect } from "@playwright/test";
const token = "browser-test-token-with-at-least-32-characters";
async function connect(page) {
  await page.locator("#settings").click();
  await page.locator("#server-url").fill("http://127.0.0.1:8091");
  await page.locator("#server-token").fill(token);
  await page.locator("#passphrase").fill("browser test secret passphrase");
  await page.locator("#connect").click();
  await expect(page.locator("#status")).toContainText("Synced");
  await page
    .locator("#settings-dialog")
    .getByRole("button", { name: "Close", exact: true })
    .click();
}
async function sync(page) {
  const response = page.waitForResponse((response) =>
    response.url().includes("/v1/records?after="),
  );
  await page.locator("#sync").click();
  await response;
  await expect(page.locator("#sync")).toHaveAttribute("data-state", "ready");
  await expect(page.locator("#settings-dialog")).toBeHidden();
}
test("toolbar Sync runs directly and shows failure, recovery and offline states", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(page.locator("#sync")).toHaveAttribute("data-state", "busy");
  await page.locator("#sync").click();
  await expect(page.locator("#settings-dialog")).toBeVisible();
  await page
    .locator("#settings-dialog")
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await connect(page);
  await sync(page);

  await page.route("**/v1/routes", (route) =>
    route.fulfill({ status: 503, body: "Unavailable" }),
  );
  await page.locator("#sync").click();
  await expect(page.locator("#sync")).toHaveAttribute("data-state", "error");
  await expect(page.locator("#sync")).toHaveAttribute("title", /503/);
  await expect(page.locator("#error")).toBeVisible();
  await expect(page.locator("#settings-dialog")).toBeHidden();
  await page.unroute("**/v1/routes");
  const foregroundResponse = page.waitForResponse((response) =>
    response.url().includes("/v1/records?after="),
  );
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await foregroundResponse;
  await expect(page.locator("#sync")).toHaveAttribute("data-state", "ready");
  await expect(page.locator("#error")).toBeHidden();
  await page.route("**/v1/routes", (route) => route.abort("failed"));
  await page.locator("#sync").click();
  await expect(page.locator("#error")).toContainText("GET /v1/routes");
  await expect(page.locator("#error")).toContainText(
    "request or response failed",
  );
  await page.unroute("**/v1/routes");
  await sync(page);
  await expect(page.locator("#error")).toBeHidden();
  await context.setOffline(true);
  await page.locator("#sync").click();
  await expect(page.locator("#sync")).toHaveAttribute("data-state", "busy");
  await expect(page.locator("#sync")).toHaveAttribute("title", /offline/);
});

test("sync unlock survives reload and offline reload until Lock clears it", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("Not configured");
  await connect(page);
  await page.reload();
  await expect(page.locator("#status")).toContainText("Synced");

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#status")).toContainText("Sync unlocked offline");
  await page.locator("#settings").click();
  await expect(page.locator("#server-url")).toHaveValue(
    "http://127.0.0.1:8091",
  );
  await expect(page.locator("#passphrase")).toHaveValue("");
  await page.locator("#lock").click();
  await expect(page.locator("#status")).toContainText("Sync locked");

  await context.setOffline(false);
  await page.reload();
  await expect(page.locator("#status")).toContainText("Sync locked");
  await page.clock.install();
  await page.clock.runFor(65000);
  await expect(page.locator("#status")).toContainText("Sync locked");
  await connect(page);
  await expect(page.locator("#status")).toContainText("Synced");
});

test("two visible devices sync automatically after the receiver becomes idle", async ({
  browser,
}) => {
  const ca = await browser.newContext(),
    cb = await browser.newContext();
  try {
    const a = await ca.newPage(),
      b = await cb.newPage();
    for (const page of [a, b]) {
      await page.addInitScript(() => {
        navigator.serviceWorker.register = async () => {
          throw new TypeError("Service-worker registration unavailable");
        };
      });
      await page.clock.install();
      await page.goto("/");
      await expect(page.locator("#error")).toHaveText(
        "Offline cache unavailable. Keep this tab open.",
      );
    }
    await a.locator("#search").fill("Automatic sync note");
    await a.locator("#create").click();
    await connect(a);
    await connect(b);
    await b.locator(".note").filter({ hasText: "Automatic sync note" }).click();
    await b.clock.runFor(125000);
    await a
      .locator("#editor")
      .fill("Automatic sync note\nChanged without manual sync");
    const uploaded = a.waitForResponse(
      (response) =>
        response.url().endsWith("/v1/records") &&
        response.request().method() === "POST" &&
        response.ok(),
    );
    await a.clock.runFor(16000);
    await expect(a.locator("#save-status")).toHaveAttribute(
      "data-state",
      "ready",
    );
    await uploaded;
    await b.clock.runFor(305000);
    await expect(b.locator("#editor")).toHaveValue(
      "Automatic sync note\nChanged without manual sync",
    );
  } finally {
    await ca.close();
    await cb.close();
  }
});

test("two independent devices merge offline edits and recover both versions", async ({
  browser,
}) => {
  const ca = await browser.newContext(),
    cb = await browser.newContext();
  const a = await ca.newPage(),
    b = await cb.newPage();
  await a.goto("/");
  await b.goto("/");
  await expect(a.locator("#status")).toContainText("Not configured");
  await expect(b.locator("#status")).toContainText("Not configured");
  await a.locator("#search").fill("Shared note");
  await a.locator("#create").click();
  await a.locator("#editor").fill("Shared note\nbase");
  await expect(a.locator("#save-status")).toHaveAttribute(
    "data-state",
    "ready",
  );
  await a.locator("#pin-note").click();
  await expect(a.locator("#toggle-pins")).toHaveText("Pins (1)");
  await connect(a);
  await connect(b);
  await b.locator(".note").filter({ hasText: "Shared note" }).first().click();
  await expect(b.locator("#pin-note")).toHaveAttribute("aria-pressed", "true");
  await ca.setOffline(true);
  await cb.setOffline(true);
  await a.locator("#editor").fill("Shared note\nbranch A");
  await b.locator("#editor").fill("Shared note\nbranch B");
  await expect(a.locator("#save-status")).toHaveAttribute(
    "data-state",
    "ready",
  );
  await expect(b.locator("#save-status")).toHaveAttribute(
    "data-state",
    "ready",
  );
  await ca.setOffline(false);
  await sync(a);
  await cb.setOffline(false);
  await sync(b);
  await sync(a);
  await expect
    .poll(async () => a.locator("#editor").inputValue())
    .toBe(await b.locator("#editor").inputValue());
  await b.locator("#pin-note").click();
  await sync(b);
  await sync(a);
  await expect(a.locator("#pin-note")).toHaveAttribute("aria-pressed", "false");
  await expect(a.locator("#toggle-pins")).toHaveText("Pins (0)");
  await a.locator("#history").click();
  await expect(a.locator("#versions")).toContainText("Shared note\nbranch A");
  await expect(a.locator("#versions")).toContainText("Shared note\nbranch B");
  await a
    .locator("#versions article")
    .filter({ has: a.locator("strong", { hasText: /^branch ·/ }) })
    .filter({ hasText: "branch A" })
    .first()
    .getByRole("button", { name: "Recover as new note" })
    .click();
  await expect(a.locator("#editor")).toHaveValue("Shared note\nbranch A");
  await b.locator("#settings").click();
  b.once("dialog", (dialog) => dialog.accept());
  await b.locator("#republish").click();
  await expect(b.locator("#status")).toContainText("Synced");
  await expect(b.locator("#error")).toBeHidden();
  await b.locator("#lock").click();
  await expect(b.locator("#status")).toHaveText(
    "Sync locked. Enter your passphrase to resume.",
  );
  await expect(b.locator("#status")).toHaveAttribute("data-state", "busy");
  await b
    .locator("#settings-dialog")
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await expect(b.locator("#sync")).toHaveText("Sync");
  await b.locator("#sync").click();
  await expect(b.locator("#status")).toBeVisible();
  await expect(b.locator("header strong")).toHaveText("Notes");
  await ca.close();
  await cb.close();
});

test("permanent deletion syncs and discards an offline device's edits", async ({
  browser,
}) => {
  const ca = await browser.newContext(),
    cb = await browser.newContext();
  const a = await ca.newPage(),
    b = await cb.newPage();
  const title = `Permanent deletion ${Date.now()}`;

  await a.goto("/");
  await b.goto("/");
  await expect(a.locator("#status")).toContainText("Not configured");
  await expect(b.locator("#status")).toContainText("Not configured");
  await a.locator("#search").fill(title);
  await a.locator("#create").click();
  await expect(a.locator("#delete-forever")).toBeHidden();
  await a.locator("#pin-note").click();
  await expect(a.locator("#toggle-pins")).toHaveText("Pins (1)");
  await connect(a);
  await connect(b);
  await b.locator("#search").fill(title);
  await expect(b.locator(".note")).toHaveCount(1);
  await b.locator(".note").click();

  await cb.setOffline(true);
  await b.locator("#editor").fill(`${title}\nOffline edit must not return`);
  await expect(b.locator("#save-status")).toHaveAttribute(
    "data-state",
    "ready",
  );
  await a.locator("#trash-note").click();
  await expect(a.locator("#delete-forever")).toBeVisible();
  await expect(a.locator("#delete-forever")).toHaveText("Delete");
  await expect(a.locator("#delete-forever")).toHaveCSS(
    "color",
    "rgb(180, 35, 24)",
  );
  a.once("dialog", (dialog) => dialog.dismiss());
  await a.locator("#delete-forever").click();
  await expect(a.locator("#editor")).toBeEnabled();
  a.once("dialog", (dialog) => dialog.accept());
  await a.locator("#delete-forever").click();
  await expect(a.locator("#editor")).toBeDisabled();
  await sync(a);

  await cb.setOffline(false);
  await sync(b);
  await expect(b.locator("#editor")).toBeDisabled();
  await expect(b.locator(".note")).toHaveCount(0);
  await b.reload();
  await expect(b.locator("#status")).toContainText("Sync locked");
  await b.locator("#search").fill(title);
  await expect(b.locator(".note")).toHaveCount(0);

  await ca.close();
  await cb.close();
});
