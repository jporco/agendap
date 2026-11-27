import { test, expect } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:8021" });

test("histórico diferencia liberação automática de devolução confirmada", async ({ page }, info) => {
  await page.route("**/api/dispatch-notices/", r => r.fulfill({ json: [] }));
  await page.route("**/api/team-messages/alerts/", r => r.fulfill({ json: { results: [], has_more: false } }));
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const row = {
    id: 991340, vehicle_name: "Montana QA", plate: "QA13400", user_name: "Técnico QA",
    started_at: "2026-11-03T08:00:00-03:00", ended_at: "2026-11-04T00:00:00-03:00",
    start_km: 10500, end_km: null, release_reason: "automatic_midnight",
    end_notes: "Liberado automaticamente pelo sistema à meia-noite. Devolução não registrada pelo técnico. Quilometragem e combustível de devolução não informados.",
    inspections: [],
  };
  await page.route(/\/api\/fleet\/history\//, r => r.fulfill({ json: {
    results: [row, { ...row, id: row.id + 1, vehicle_name: "Gol QA", release_reason: "returned", end_notes: "Devolvido na empresa", end_km: 10520 }], next: null,
  } }));
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  await page.locator(".sidebar").getByRole("button", { name: /^Frota/ }).click();
  await page.getByRole("button", { name: "Histórico da equipe", exact: true }).click();
  await expect(page.getByText("Liberação automática · devolução não registrada", { exact: true })).toHaveCount(1);
  const automatic = page.getByRole("row").filter({ hasText: "Montana QA" });
  await expect(automatic).toContainText("10");
  await automatic.getByRole("button", { name: "Inspeções e fotos" }).click();
  await expect(page.getByRole("dialog")).toContainText("Encerramento pelo sistema");
  await expect(page.getByRole("dialog")).toContainText("Devolução não registrada pelo técnico");
  await page.screenshot({ path: info.outputPath("automatic-release.png") });
});
