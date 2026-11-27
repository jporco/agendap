import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
test.use({ baseURL: "http://127.0.0.1:8021" });
const fixtures = JSON.parse(
  fs.readFileSync(
    "../.runtime/joint-photos-114-20261029/qa-fixtures.json",
    "utf8",
  ),
);
async function login(page: Page, caps: Record<string, boolean> = {}) {
  await page.route("**/api/dispatch-notices/", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/team-messages/alerts/", (r) =>
    r.fulfill({ json: { results: [], has_more: false } }),
  );
  await page.route("**/api/bootstrap/", async (r) => {
    const data = await (await r.fetch()).json();
    data.user.capabilities = { ...data.user.capabilities, ...caps };
    await r.fulfill({ json: data });
  });
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("joint114qa-admin");
  await page
    .getByLabel("Senha", { exact: true })
    .fill("QA-only-joint-114-784392!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.isVisible()) await menu.click();
}
for (const theme of ["dark", "light"])
  test(`duas avarias, uma ação simétrica e resolução independente ${theme}`, async ({
    page,
  }, info) => {
    let seen = false;
    const resolved = new Set<number>();
    const at = "2026-10-29T12:00:00Z";
    const row = {
      id: 999946,
      vehicle_name: "Montana QA114",
      plate: "QA114",
      actor: "Técnico de teste",
      occurred_at: at,
      problems: ["Vidros", "Pneus"],
    };
    await page.route(/\/api\/fleet\/problem-alerts\/(?:\?summary=1)?$/, (r) =>
      r.fulfill({ json: { unread: seen ? 0 : 1, results: seen ? [] : [row] } }),
    );
    await page.route("**/api/fleet/problem-alerts/999946/", (r) => {
      if (r.request().method() === "POST") {
        seen = true;
        return r.fulfill({ json: { seen: true } });
      }
      return r.fulfill({
        json: {
          ...row,
          issues: [1, 2].map((id) => ({
            id: 999946 + id,
            version: resolved.has(id) ? 2 : 1,
            description:
              id === 1
                ? "Para-brisa com trinca"
                : "Pneus dianteiros com desgaste",
            state: resolved.has(id) ? "resolved" : "pending",
            actor: "Técnico de teste",
            created_at: at,
            resolved_by: resolved.has(id) ? "Gerente QA" : "",
            resolved_at: resolved.has(id) ? at : null,
            resolution: resolved.has(id) ? "Peça substituída e conferida" : "",
            occurrence: { actor: "Técnico de teste", reported_at: at },
          })),
          inspection: {
            created_at: at,
            actor: "Técnico de teste",
            odometer: 85152,
            fuel: "half",
            answers: { glass: false, tires: false, brakes: true },
            items: { glass: "Vidros", tires: "Pneus", brakes: "Freios" },
            notes: "Trinca e desgaste registrados na inspeção",
            photos: [
              {
                id: 1,
                url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jM9sAAAAASUVORK5CYII=",
              },
            ],
          },
        },
      });
    });
    await page.route(/\/api\/fleet\/issues\/99994[78]\/$/, (r) => {
      const id =
        Number(
          r
            .request()
            .url()
            .match(/(\d+)\/$/)![1],
        ) - 999946;
      expect(r.request().postDataJSON()).toMatchObject({
        state: "resolved",
        resolution: "Peça substituída e conferida",
      });
      resolved.add(id);
      seen = resolved.size === 2;
      return r.fulfill({ json: { id: 999946 + id, version: 2 } });
    });
    await login(page, { fleet_view_issues: true, fleet_resolve_issues: true });
    await page.evaluate((t) => localStorage.setItem("agenda-theme", t), theme);
    await page.reload();
    await page
      .locator(".sidebar")
      .getByRole("button", { name: /^Frota/ })
      .click();
    await page.getByRole("button", { name: /Montana QA114.*QA114/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("button", { name: "Resolver problema", exact: true }),
    ).toHaveCount(1);
    expect(seen).toBe(false);
    for (const button of await dialog
      .locator(".fleet-alert-actions button")
      .all()) {
      expect(
        await button.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
    }
    const tab = page.getByRole("button", { name: "Veículos", exact: true });
    await expect(tab).toHaveClass(/active/);
    await dialog
      .getByRole("button", { name: "Resolver problema", exact: true })
      .click();
    await expect(dialog).toContainText("Problemas deste registro");
    await expect(dialog).not.toContainText("Quilometragem");
    await expect(
      dialog.getByRole("button", { name: "Resolver", exact: true }),
    ).toHaveCount(2);
    await expect(dialog.getByRole("img")).toHaveCount(1);
    const issue = dialog.getByRole("region", { name: "Para-brisa com trinca" });
    await issue.getByRole("button", { name: "Resolver", exact: true }).click();
    await issue
      .getByLabel("Resolução da avaria")
      .fill("Peça substituída e conferida");
    await issue.getByRole("button", { name: "Concluir", exact: true }).click();
    await expect(issue).toContainText("Resolvido");
    await expect(issue).toContainText("Gerente QA");
    await expect(page.locator(".fleet-alert-count")).toHaveCount(1);
    expect([...resolved]).toEqual([1]);
    await expect(
      dialog.getByRole("button", { name: "Resolver", exact: true }),
    ).toHaveCount(1);
    await expect(tab).toHaveClass(/active/);
    await page.screenshot({ path: info.outputPath(`resolucao-${theme}.png`) });
    await dialog
      .getByRole("button", { name: "Fechar painel", exact: true })
      .click();
    await expect(tab).toHaveClass(/active/);
  });
test("fotos reais ficam separadas por finalidade e serviço tem regra explícita", async ({
  page,
}, info) => {
  test.setTimeout(60000);
  await login(page);
  const id = fixtures["23"].jobs.photos;
  const response = await page.request.get(`/api/appointments/${id}/`);
  expect(response.ok()).toBe(true);
  const job = await response.json();
  expect(job.photo_counts).toMatchObject({
    reference: 1,
    before: 2,
    during: 1,
    after: 2,
  });
  await page.goto(
    `/?date=${(job.work_started_at || job.starts_at).slice(0, 10)}`,
  );
  await page
    .getByRole("button", {
      name: `Abrir atendimento #${job.identifier || job.id}: ${job.client_name}`,
      exact: true,
    })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /^Anexos/ }).click();
  for (const name of [
    "Fotos do agendamento",
    "Antes do atendimento",
    "Durante o atendimento",
    "Depois do atendimento",
  ])
    await expect(
      dialog.getByRole("heading", { name, exact: true }),
    ).toBeVisible();
  await page.screenshot({ path: info.outputPath("fotos-organizadas.png") });
  await dialog
    .getByRole("button", { name: "Fechar painel", exact: true })
    .click();
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  await page
    .locator(".sidebar")
    .getByRole("button", { name: /^Serviços(?: e veículos)?$/ })
    .click();
  await page
    .getByRole("row")
    .filter({ hasText: "QA114 fotos antes e depois" })
    .getByRole("button")
    .click();
  const edit = page.getByRole("dialog");
  await expect(edit.getByLabel("Fotos da execução")).toHaveValue(
    "before_after",
  );
  await expect(
    edit.getByLabel("Fotos da execução").locator("option"),
  ).toHaveText(["Seguir padrão do sistema", "Exigir fotos de antes e depois"]);
});
test("participação encerrada aparece com os demais na mesma O.S. e no histórico", async ({
  page,
}, info) => {
  test.setTimeout(60000);
  await login(page);
  const id = fixtures["23"].jobs.leave;
  const job = await (await page.request.get(`/api/appointments/${id}/`)).json();
  expect(job.execution_mode).toBe("joint");
  expect(job.joint_participants).toHaveLength(2);
  expect(job.joint_participants.filter((p: any) => p.ended_at)).toHaveLength(1);
  await page.goto(
    `/?date=${(job.work_started_at || job.starts_at).slice(0, 10)}`,
  );
  await page
    .getByRole("button", {
      name: `Abrir atendimento #${job.identifier || job.id}: ${job.client_name}`,
      exact: true,
    })
    .first()
    .click();
  const dialog = page.getByRole("dialog"),
    section = dialog.locator(".joint-participation");
  for (const person of job.joint_participants)
    await expect(section).toContainText(person.name);
  await expect(section).toContainText("Participação encerrada");
  await expect(section).toContainText("Precisei sair");
  await expect(
    section.getByRole("button", {
      name: "Encerrar minha participação",
      exact: true,
    }),
  ).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("participacao-equipe.png") });
  await dialog.getByRole("button", { name: "Histórico", exact: true }).click();
  await expect(dialog).toContainText("Participação encerrada");
  await expect(dialog).not.toContainText("participation_end");
});
