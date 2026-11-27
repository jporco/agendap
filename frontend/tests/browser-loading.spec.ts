import { test, expect } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:8021" });
for (const mode of [
  "denied-access",
  "denied-read",
  "quota-exceeded",
] as const) {
  test(`login and agenda survive browser preferences: ${mode}`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript((failure) => {
      if (failure === "denied-access") {
        Object.defineProperty(window, "localStorage", {
          get() {
            throw new DOMException("Storage denied", "SecurityError");
          },
        });
      } else {
        const method = failure === "denied-read" ? "getItem" : "setItem";
        Object.defineProperty(Storage.prototype, method, {
          value() {
            throw new DOMException(
              "Storage unavailable",
              failure === "denied-read"
                ? "SecurityError"
                : "QuotaExceededError",
            );
          },
        });
      }
    }, mode);
    await page.goto("/?date=2029-12-11");
    await expect(
      page.getByRole("button", { name: "Entrar", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Tema escuro", exact: true })
      .click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
    await page
      .getByLabel("Senha", { exact: true })
      .fill("QA-only-admin-439482!");
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page.locator(".day-board")).toBeVisible();
    await page
      .getByRole("button", { name: "Alternar tema", exact: true })
      .click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.getByText("Auto · 7s", { exact: true }).click();
    await expect(
      page.getByText("Auto · 7s", { exact: true }).locator("input"),
    ).not.toBeChecked();
    expect(errors).toEqual([]);
    await page.reload();
    await expect(page.locator(".day-board")).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("blocked scripts keep a visible recovery screen without relaxing CSP", async ({
  page,
}) => {
  await page.route("**/assets/*.js", (route) => route.abort());
  const response = await page.goto("/");
  expect(response!.headers()["content-security-policy"]).toContain(
    "script-src 'self'",
  );
  await expect(
    page.getByRole("heading", { name: "Carregando agenda…", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Recarregar página", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/verifique se alguma extensão/)).toBeVisible();
});

test("cache headers and stale asset failures are explicit", async ({
  page,
}) => {
  const html = await page.request.get("/");
  expect(html.headers()["cache-control"]).toBe("no-cache");
  const asset = (await html.text()).match(/src="(\/assets\/[^\"]+\.js)"/)![1];
  const script = await page.request.get(asset);
  expect(script.status()).toBe(200);
  expect(script.headers()["cache-control"]).toContain("immutable");
  const missing = await page.request.get("/assets/old-version-missing.js");
  expect(missing.status()).toBe(404);
});
