import { test, expect, type Page } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:5186" });
const car = {
  id: 8,
  name: "Carro QA",
  plate: "QA13600",
  active: true,
  maintenance: false,
  version: 1,
  odometer: 100,
  next_maintenance_km: null,
  state: "available",
  check_required: true,
  open_issues: [
    {
      id: 7,
      item: "lights",
      description: "Farol esquerdo queimado",
      state: "pending",
    },
    { id: 9, item: "", description: "Porta riscada", state: "pending" },
  ],
};
const issue = {
  id: 7,
  vehicle: 8,
  vehicle_name: car.name,
  description: "Farol esquerdo queimado",
  item: "lights",
  state: "pending",
  actor: "Técnico QA",
  created_at: "2026-11-05T13:00:00Z",
  resolution: "",
  version: 1,
  occurrence_count: 0,
};
async function setup(page: Page, edit = false) {
  const mutations: any[] = [];
  const state = { ...issue };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (method !== "GET") {
      mutations.push({
        url: url.pathname,
        data: route.request().postDataJSON(),
      });
      if (method === "PATCH")
        Object.assign(state, route.request().postDataJSON(), {
          version: state.version + 1,
        });
      await route.fulfill({ json: { id: 7, version: state.version } });
      return;
    }
    const json =
      url.pathname === "/api/fleet/"
        ? {
            enabled: true,
            vehicles: [car],
            requests: [],
            own: null,
            items: { lights: "Faróis", oil: "Óleo" },
            positions: { front: "Frente" },
            fuel: { half: "1/2" },
            day: "2026-11-05",
          }
        : url.pathname === "/api/fleet/issues/"
          ? { results: [state], next: null }
          : { results: [], next: null, unread: 0 };
    await route.fulfill({ json });
  });
  await page.goto(`/tests/harness/fleet136.html${edit ? "?edit=1" : ""}`);
  await expect(page.locator(".fleet-vehicle")).toBeVisible();
  return mutations;
}
for (const width of [1440, 390])
  for (const theme of ["light", "dark"])
    test(`linhas e resolução no detalhe ${width} ${theme}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 950 });
      await page.addInitScript((theme) => {
        document.addEventListener("DOMContentLoaded", () => {
          document.documentElement.dataset.theme = theme;
        });
      }, theme);
      const mutations = await setup(page);
      await page
        .getByRole("button", { name: "Avarias e alertas", exact: true })
        .click();
      const row = page.locator(".fleet-issue-row");
      await expect(row).toBeVisible();
      await expect(page.getByText(/gravidade/i)).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Resolver avaria", exact: true }),
      ).toHaveCount(0);
      await row.click();
      await page
        .getByRole("button", { name: "Resolver avaria", exact: true })
        .click();
      await page.getByLabel("Resolução da avaria").fill("Lâmpada substituída");
      await page
        .getByRole("button", { name: "Marcar resolvida", exact: true })
        .click();
      await expect.poll(() => mutations.length).toBe(1);
      expect(mutations[0].data).toEqual({
        version: 1,
        state: "resolved",
        resolution: "Lâmpada substituída",
      });
      await expect(
        page.getByRole("button", { name: "Corrigir / reabrir", exact: true }),
      ).toHaveCount(0);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBeTruthy();
      await page.screenshot({
        path: `.runtime/batch-136/fleet-${theme}-${width}.png`,
        fullPage: true,
      });
    });
test("atalhos preselecionam carro e não mostram gravidade", async ({
  page,
}) => {
  const mutations = await setup(page);
  await page
    .getByRole("button", { name: "Registrar problema · Carro QA", exact: true })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Veículo", exact: true }),
  ).toHaveValue("8");
  await expect(page.getByText("Gravidade", { exact: true })).toHaveCount(0);
  await page.getByLabel("Descrição da avaria").fill("Porta traseira riscada");
  await page
    .getByRole("button", { name: "Registrar avaria", exact: true })
    .click();
  await expect.poll(() => mutations.length).toBe(1);
  expect(mutations[0].data).toEqual({
    vehicle: 8,
    description: "Porta traseira riscada",
  });
  await page
    .getByRole("button", {
      name: "Registrar manutenção · Carro QA",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Veículo", exact: true }),
  ).toHaveValue("8");
});
test("pendências persistem no novo checklist e complemento é opcional", async ({
  page,
}) => {
  await setup(page);
  await page
    .getByRole("button", { name: "Retirar veículo", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Problemas em acompanhamento" }),
  ).toContainText("Porta riscada");
  const lights = page.getByRole("group", { name: "Faróis", exact: true });
  await expect(
    lights.getByRole("button", { name: "Problema", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Tudo normal", exact: true }).click();
  await expect(
    lights.getByRole("button", { name: "Problema", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByLabel("Observação complementar (opcional)"),
  ).not.toHaveAttribute("required");
});
test("correção explícita exige motivo e reabre no detalhe", async ({
  page,
}) => {
  const mutations = await setup(page, true);
  await page
    .getByRole("button", { name: "Avarias e alertas", exact: true })
    .click();
  await page.locator(".fleet-issue-row").click();
  await page
    .getByRole("button", { name: "Corrigir / reabrir", exact: true })
    .click();
  await page
    .getByLabel("Observação / descrição do problema")
    .fill("Farol direito queimado");
  await page
    .getByRole("button", { name: "Salvar correção", exact: true })
    .click();
  expect(mutations).toHaveLength(0);
  await page.getByLabel("Motivo da correção").fill("Corrigir lado informado");
  await page
    .getByRole("button", { name: "Salvar correção", exact: true })
    .click();
  await expect.poll(() => mutations.length).toBe(1);
  expect(mutations[0].data).toEqual({
    version: 1,
    description: "Farol direito queimado",
    reason: "Corrigir lado informado",
  });
});

test('revisão de observação conserva o original visível', async ({page}) => {
 const mutations = await setup(page, true);
 await page.route(/\/api\/fleet\/issues\/\?/, route => route.fulfill({json: {results: [{...issue, occurrence_count: 1}], next: null}}));
 await page.route('**/api/fleet/issues/7/occurrences/**', route => route.fulfill({json: {results: [{id: 81, item_label: 'Faróis', actor: 'Técnico QA', reported_at: issue.created_at, notes: 'Texto original', notes_revision: {notes: 'Texto revisado', actor: 'Gestor QA', created_at: issue.created_at, reason: 'Correção anterior'}, has_evidence: false}], next: null}}));
 await page.getByRole('button', {name: 'Avarias e alertas', exact: true}).click();
 await page.locator('.fleet-issue-row').click();
 await page.getByRole('button', {name: 'Ver histórico de relatos', exact: true}).click();
 await expect(page.getByText('Texto original', {exact: true})).toBeVisible();
 await expect(page.getByText('Texto revisado', {exact: true})).toBeVisible();
 await page.getByRole('button', {name: 'Corrigir observação', exact: true}).click();
 await page.getByLabel('Observação revisada').fill('Nova revisão auditada');
 await page.getByLabel('Motivo da revisão').fill('Ajustar informação complementar');
 await page.getByRole('button', {name: 'Salvar revisão', exact: true}).click();
 await expect.poll(() => mutations.length).toBe(1);
 expect(mutations[0].data).toEqual({version: 1, occurrence: 81, observation: 'Nova revisão auditada', reason: 'Ajustar informação complementar'});
});
test('reabre avaria resolvida somente com controle de correção explícito', async ({page}) => {
 const mutations = await setup(page, true);
 await page.route(/\/api\/fleet\/issues\/\?/, route => route.fulfill({json: {results: [{...issue, state: 'resolved', resolution: 'Lâmpada trocada'}], next: null}}));
 await page.getByRole('button', {name: 'Avarias e alertas', exact: true}).click(); await page.locator('.fleet-issue-row').click();
 await page.getByRole('button', {name: 'Corrigir / reabrir', exact: true}).click();
 await page.getByRole('checkbox', {name: 'Reabrir problema', exact: true}).check();
 await page.getByLabel('Motivo da correção').fill('Problema voltou a ocorrer');
 await page.getByRole('button', {name: 'Salvar correção', exact: true}).click();
 await expect.poll(() => mutations.length).toBe(1);
 expect(mutations[0].data).toMatchObject({state: 'pending', resolution: '', reason: 'Problema voltou a ocorrer'});
});
test('alerta compacto abre e resolve dentro do mesmo painel', async ({page}) => {
 const mutations = await setup(page);
 const alert = {id: 70, vehicle_name: car.name, plate: car.plate, actor: 'Técnico QA', occurred_at: issue.created_at, problems: ['Farol esquerdo queimado'], issues: [issue]};
 await page.route('**/api/fleet/problem-alerts/**', route => route.fulfill({json: new URL(route.request().url()).pathname.endsWith('/70/') ? alert : {results: [alert], unread: 1}}));
 await page.evaluate(() => window.dispatchEvent(new Event('fleet-alerts-changed')));
 const row = page.locator('.fleet-alert-row'); await expect(row).toBeVisible(); await row.click();
 await page.getByRole('button', {name: 'Resolver problema', exact: true}).click();
 await page.getByRole('button', {name: 'Resolver', exact: true}).click();
 await page.getByLabel('Resolução da avaria').fill('Lâmpada substituída');
 await page.getByRole('button', {name: 'Concluir', exact: true}).click();
 await expect.poll(() => mutations.length).toBe(1);
 expect(mutations[0].url).toBe('/api/fleet/issues/7/');
});
