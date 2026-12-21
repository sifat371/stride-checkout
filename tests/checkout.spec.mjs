import { test, expect } from "@playwright/test";
test("same-tick repeated click, delayed confirmation and reload", async ({
  page,
}) => {
  let posts = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/orders")) posts++;
  });
  await page.goto("/");
  await page.getByLabel("Delay confirmation").check();
  const place = page.getByText("Place order");
  await expect(place).toBeEnabled();
  await place.evaluate((button) => {
    button.click();
    button.click();
  });
  await expect(page.getByText("Checking order…")).toBeDisabled();
  await expect(page.locator(".receipt")).toBeVisible();
  const id = await page.locator("strong").textContent();
  await page.reload();
  await expect(page.locator("strong")).toHaveText(id);
  expect(posts).toBe(1);
});
test("response dropped after commit, safe retry, then deliberate new order", async ({
  page,
}) => {
  const responses = [];
  await page.route("**/api/orders", async (route) => {
    const r = await route.fetch();
    responses.push([r.status(), (await r.json()).id]);
    if (responses.length === 1) await route.abort();
    else await route.fulfill({ response: r });
  });
  await page.goto("/");
  await page.getByLabel("Add pair").click();
  await page.getByText("Place order").click();
  await page.getByText("Retry safely").click();
  await expect(page.locator(".receipt .total b")).toHaveText("৳6,980");
  expect(responses[0][0]).toBe(201);
  expect(responses[1]).toEqual([200, responses[0][1]]);
  await page.getByText("Start a new order").click();
  await page.getByText("Place order").click();
  await expect(page.locator("strong")).toBeVisible();
  expect(responses[2][1]).not.toBe(responses[0][1]);
});
test("mobile burst receives 1 create and 9 replays", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await page.getByLabel("Send 10").check();
  await page.getByText("Place order").click();
  await expect(page.locator(".report")).toContainText(
    "10 replies · 9 replays · 1 saved in SQLite",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    375,
  );
});
test("two tabs share a checkout and display the same receipt", async ({
  context,
}) => {
  const tabs = await Promise.all([context.newPage(), context.newPage()]);
  await Promise.all(tabs.map((tab) => tab.goto("/")));
  await Promise.all(
    tabs.map((tab) => expect(tab.getByText("Place order")).toBeEnabled()),
  );
  await Promise.all(
    tabs.map((tab) =>
      tab.evaluate(() => document.querySelector(".cta").click()),
    ),
  );
  for (const tab of tabs) await expect(tab.locator("strong")).toBeVisible();
  expect(await tabs[0].locator("strong").textContent()).toEqual(
    await tabs[1].locator("strong").textContent(),
  );
});
test("reload after a failed send keeps the pending request and original quantity", async ({
  page,
}) => {
  const sent = [];
  await page.route("**/api/orders", async (route) => {
    sent.push(route.request().headers()["idempotency-key"]);
    if (sent.length === 1) await route.abort();
    else await route.continue();
  });
  await page.goto("/");
  await page.getByLabel("Add pair").click();
  await page.getByText("Place order").click();
  await expect(page.getByText("Retry safely")).toBeVisible();
  await page.reload();
  await page.getByText("Retry safely").click();
  await expect(page.locator(".receipt .total b")).toHaveText("৳6,980");
  expect(sent).toHaveLength(2);
  expect(sent[0]).toBe(sent[1]);
});
test("test bench shows actual evidence, keeps checkout independent, exports JSON", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Add pair").click();
  await page.getByText("Test bench", { exact: true }).first().click();
  await page.getByText("Run all tests").click();
  await expect(page.getByText("4 of 4 passed")).toBeVisible();
  await page.getByText("New key on every click").click();
  await expect(page.locator("details[open] tbody tr")).toHaveCount(20);
  const pending = page.waitForEvent("download");
  await page.getByText("Download results").click();
  const download = await pending;
  const { readFile } = await import("node:fs/promises");
  const results = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(results[1].proof.distinctKeys).toBe(20);
  expect(results[1].proof.orders).toBe(1);
  await page.locator('a[href="#checkout"]').click();
  await expect(page.locator(".details .total b")).toHaveText("৳6,980");
});
test("fast response does not place the next order button under a repeated tap", async ({
  page,
}) => {
  let orders = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/orders")) orders++;
  });
  await page.goto("/");
  const place = page.getByText("Place order");
  await expect(place).toBeEnabled();
  const { x, y, width, height } = await place.boundingBox();
  await page.mouse.click(x + width / 2, y + height / 2);
  await expect(page.locator(".receipt")).toBeVisible();
  for (let i = 0; i < 6; i++)
    await page.mouse.click(x + width / 2, y + height / 2);
  await expect(page.locator(".receipt")).toBeVisible();
  expect(orders).toBe(1);
});
