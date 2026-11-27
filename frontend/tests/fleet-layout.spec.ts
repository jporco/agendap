import { test, expect } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
test("Frota em tela estreita não cria rolagem horizontal", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Abrir menu", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator(".sidebar")
    .getByRole("button", { name: /^Frota/ })
    .click();
  await expect(
    page.getByRole("heading", { name: "Frota", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".fleet-vehicle").first()).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("fleet-narrow.png"),
    fullPage: true,
  });
  console.log(
    await page.evaluate(() =>
      Array.from(document.querySelectorAll(".fleet-page *"))
        .filter((e) => e.getBoundingClientRect().right > innerWidth)
        .slice(0, 20)
        .map((e) => ({
          tag: e.tagName,
          cls: e.className,
          right: e.getBoundingClientRect().right,
          width: e.getBoundingClientRect().width,
        })),
    ),
  );
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});
