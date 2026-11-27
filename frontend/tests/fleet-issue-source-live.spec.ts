import { test, expect } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:8021" });

test("avaria real da base QA abre sua inspeção e carrega todas as fotos privadas", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Notificações", exact: true }),
  ).toBeVisible();
  const list = await page.request.get("/api/fleet/issues/?offset=0");
  expect(list.status()).toBe(200);
  const issue = (await list.json()).results.find((r: any) => r.source);
  expect(
    issue,
    "QA contém a avaria registrada pelo fluxo de checklist",
  ).toBeTruthy();
  const response = await page.request.get(
    `/api/fleet/issues/${issue.id}/inspection/`,
  );
  expect(response.status()).toBe(200);
  const source = await response.json();
  expect(source.inspections).toHaveLength(1);
  expect(source.inspections[0].id).toBe(issue.source.inspection);
  expect(source.id).toBe(issue.source.custody);
  expect(source.inspections[0].photos.length).toBeGreaterThanOrEqual(5);
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  await page
    .locator(".sidebar")
    .getByRole("button", { name: /^Frota/ })
    .click();
  await page
    .getByRole("button", { name: "Avarias e alertas", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: `Abrir check-in de origem da avaria #${issue.id}`,
      exact: true,
    })
    .click();
  const panel = page.locator(".fleet-inspection-history");
  await expect(panel).toBeVisible();
  await expect(panel.locator("section")).toHaveCount(1);
  await expect(panel.locator("img")).toHaveCount(
    source.inspections[0].photos.length,
  );
  for (const img of await panel.locator("img").all()) {
    await img.scrollIntoViewIfNeeded();
    await expect
      .poll(() => img.evaluate((e: HTMLImageElement) => e.naturalWidth))
      .toBeGreaterThan(0);
  }
  await page.screenshot({
    path: "../.runtime/fleet-issue-source-20261025/source-real-qa.png",
    fullPage: true,
  });
});
