import { test, expect, type Page } from "@playwright/test";

async function login(page: Page, user = "admin", password = "admin") {
  await page.goto("/");
  await expect(
    page.getByRole("heading", {
      name: ".Com Informática Faz parte da sua vida!",
    }),
  ).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator(".login-brand > img")
        .evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBeGreaterThan(0);
  await page.getByLabel("Usuário", { exact: true }).fill(user);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Agenda de atendimentos" }),
  ).toBeVisible();
  await expect(page.locator(".day-column").first()).toBeVisible();
  await expect(page.locator(".team-chip")).toHaveCount(0);
}
async function request(
  page: Page,
  path: string,
  body: unknown,
  method = "POST",
) {
  return page.evaluate(
    async ({ path, body, method }) => {
      const token =
        document.cookie
          .split("; ")
          .find((s) => s.startsWith("csrftoken="))
          ?.split("=")[1] || "";
      const r = await fetch(path, {
        method,
        headers: { "Content-Type": "application/json", "X-CSRFToken": token },
        body: JSON.stringify(body),
      });
      const data = await r.json();
      if (!r.ok) throw Error(JSON.stringify(data));
      return data;
    },
    { path, body, method },
  );
}
test("agenda, navigation, themes and responsive layout", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  const lightHero = await page.locator(".login-brand").evaluate((node) => getComputedStyle(node).backgroundImage);
  const lightForm = await page.locator(".login-form").evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(await page.locator(".login-theme").evaluate((node) => node.getBoundingClientRect().width)).toBeLessThan(200);
  await page.getByRole("button", { name: "Tema escuro" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await page.locator(".login-brand").evaluate((node) => getComputedStyle(node).backgroundImage)).not.toBe(lightHero);
  expect(await page.locator(".login-form").evaluate((node) => getComputedStyle(node).backgroundColor)).not.toBe(lightForm);
  await page.getByRole("button", { name: "Tema claro" }).click();
  await login(page);
  await expect(page.getByRole("button", { name: "Mostrar resumo da equipe" })).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "Mostrar resumo da equipe" }).click();
  await expect(page.locator(".team-chip").first()).toBeVisible();
  await page.getByRole("button", { name: "Ocultar resumo da equipe" }).click();
  await expect(page.locator(".team-chip")).toHaveCount(0);
  await page.getByRole("button", { name: "Semana", exact: true }).click();
  await expect(page.locator(".week-day")).toHaveCount(7);
  await page.screenshot({
    path: "../.runtime/qa/agenda-week.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Dia", exact: true }).click();
  expect(await page.locator(".day-column").count()).toBeGreaterThanOrEqual(4);
  await expect(page.locator(".day-column").first().locator(".slot-time").first()).toHaveText("08:00");
  await page.screenshot({
    path: "../.runtime/qa/agenda-day.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Alternar tema" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({
    path: "../.runtime/qa/agenda-dark.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Mês", exact: true }).click();
  await expect(page.locator(".month-cell")).toHaveCount(42);
  for (const [nav, heading] of [
    ["Clientes e contratos", "Clientes e contratos"],
    ["Serviços e veículos", "Serviços e veículos"],
    ["Ordens de Serviço", "Ordens de Serviço"],
    ["Usuários e permissões", "Usuários e permissões"],
    ["Configurações", "Configurações"],
    ["Equipe em campo", "Equipe em campo"],
  ]) {
    await page
      .locator("nav")
      .getByRole("button", { name: nav, exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: heading, exact: true }).first(),
    ).toBeVisible();
  }
  await page.getByRole("button", { name: "Alternar tema" }).click();
  await page
    .locator("nav")
    .getByRole("button", { name: /Agenda/ })
    .click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Dia", exact: true }).click();
  await page.screenshot({
    path: "../.runtime/qa/agenda-mobile.png",
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
  expect(errors).toEqual([]);
});

test("drag a booking to a different technician and time", async ({ page }) => {
  await login(page);
  const bootstrap = await page.request
    .get("/api/bootstrap/")
    .then((r) => r.json());
  const techs = bootstrap.directory.filter((u: any) => u.is_technician);
  const clients = await page.request.get("/api/clients/").then((r) => r.json());
  const services = await page.request
    .get("/api/services/")
    .then((r) => r.json());
  const day = "2027-08-26";
  const row = await request(page, "/api/appointments/", {
    client: clients[1].id,
    technician: techs[0].id,
    service: services[0].id,
    vehicle: null,
    price: "90.00",
    covered: false,
    starts_at: day + "T09:30:00-03:00",
    ends_at: day + "T10:30:00-03:00",
    description: "Verificação do arraste de horário.",
  });
  await page.getByRole("button", { name: "Dia", exact: true }).click();
  await page.getByLabel("Ir para data").fill(day);
  const card = page
    .locator(".day-event .appointment")
    .filter({ hasText: "#" + String(row.id).padStart(4, "0") });
  await expect(card).toBeVisible();
  await expect(card.locator(".event-time")).toContainText("09:30");
  await expect(card).toHaveClass(/off-hour-event/);
  await expect(page.locator(".day-column").nth(1).locator(".special-slot")).toContainText("09:30");
  const target = page.locator(".day-column").nth(1);
  await target.locator(".hour-slot").nth(4).scrollIntoViewIfNeeded();
  const sourceBox = (await card.boundingBox())!;
  const targetBox = (await target.boundingBox())!;
  await page.mouse.move(sourceBox.x + 15, sourceBox.y + 15);
  await page.mouse.down();
  await page.mouse.move(sourceBox.x + 30, sourceBox.y + 30, { steps: 5 });
  await page.mouse.move(targetBox.x + 70, targetBox.y + 4 * 78 + 4, {
    steps: 15,
  });
  await page.mouse.up();
  await expect(page.getByRole("dialog", { name: "Confirmar reagendamento" })).toBeVisible();
  const before = await page.request.get(`/api/appointments/${row.id}/`).then((r) => r.json());
  expect(before.technician).toBe(techs[0].id);
  await page.getByRole("button", { name: "Confirmar reagendamento" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Atendimento reagendado" }),
  ).toBeVisible();
  const changed = await page.request
    .get(`/api/appointments/${row.id}/`)
    .then((r) => r.json());
  expect(changed.technician).toBe(techs[1].id);
  expect(new Date(changed.starts_at).toISOString()).toContain("T15:00:00");
  await page.evaluate(
    async ({ id, version }) => {
      const token = document.cookie
        .split("; ")
        .find((s) => s.startsWith("csrftoken="))!
        .split("=")[1];
      await fetch(`/api/appointments/${id}/`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", "X-CSRFToken": token },
        body: JSON.stringify({
          version,
          reason: "Finalização do teste de arraste.",
        }),
      });
    },
    { id: row.id, version: changed.version },
  );
});

test("schedule form, conflict, reschedule and cancellation", async ({
  page,
}) => {
  await login(page);
  await page
    .getByRole("button", { name: "Novo atendimento", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const initialClients = await page.request.get("/api/clients/").then((response) => response.json());
  await page.getByLabel("Cliente", { exact: true }).fill(initialClients[0].data.name.split(" · ")[0]);
  await expect(page.locator(".client-picker-list button").filter({ hasText: initialClients[0].data.name }).first()).toBeVisible();
  await page.locator(".client-picker-list button").filter({ hasText: initialClients[0].data.name }).first().click();
  const initialServices = await page.request.get("/api/services/").then((response) => response.json());
  const initialTechs = await page.request.get("/api/bootstrap/").then((response) => response.json());
  await page.getByRole("combobox", { name: "Tipo de serviço" }).fill(initialServices[0].name);
  await page.getByRole("option", { name: initialServices[0].name, exact: true }).click();
  await expect(page.getByLabel("Valor do atendimento (R$)")).toHaveValue(String(initialServices[0].price));
  await expect(page.getByLabel("Cobertura do atendimento")).toHaveCount(0);
  await expect(page.getByLabel("Contrato vinculado")).toHaveCount(0);
  await page.getByLabel("Técnico responsável").selectOption(String(initialTechs.directory.find((member: any) => member.is_technician).id));
  await page.getByLabel("Data", { exact: true }).fill("2027-02-10");
  await page.getByLabel("Horário de início", { exact: true }).fill("09:00");
  await page
    .getByLabel("O que deve ser feito")
    .fill("E2E: verificar o funcionamento dos computadores.");
  await page.screenshot({
    path: "../.runtime/qa/schedule-form.png",
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Agendar atendimento", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: /Atendimento #/ }),
  ).toBeVisible();
  await expect(
    page.getByText("E2E: verificar o funcionamento dos computadores."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Editar / reagendar" }).click();
  await page.getByLabel("Horário de início").fill("11:00");
  await page.getByRole("button", { name: "Salvar alterações" }).click();
  await expect(
    page.getByRole("heading", { name: /Atendimento #/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Histórico", exact: true }).click();
  await expect(page.getByText("Reagendado", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Atendimento", exact: true }).click();
  await page
    .getByRole("button", { name: "Cancelar atendimento", exact: true })
    .click();
  await page
    .getByLabel("Motivo do cancelamento")
    .fill("Cancelamento do teste de interface.");
  await page.getByRole("button", { name: "Confirmar cancelamento" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("local and store customer search in scheduling", async ({ page }) => {
  await page.route("**/api/store-clients/status/", async (route) => route.fulfill({ json: { configured: true } }));
  await page.route("**/api/store-clients/search/", async (route) => route.fulfill({ json: { results: [{ external_id: "999999", code: "999999", name: "Empresa de Integração", trade_name: "", city: "Cidade", state: "RS", document_hint: "••••0001", imported_id: null }], total: 1, page: 1, pages: 1 } }));
  await page.route("**/api/store-clients/preview/", async (route) => {
    const body = route.request().postDataJSON();
    await route.fulfill({ json: body.external_id ? { store: { external_id: "999999", code: "000999", name: "Empresa de Integração", document: "00.000.000/0001-00", address: "Rua Teste", phone: "" }, agenda_id: null, version: null, fields: [], candidates: [], similar: [] } : { store: null, agenda_id: null, version: null, fields: [], candidates: [], similar: [] } });
  });
  await page.route("**/api/store-clients/apply/", async (route) => route.fulfill({ json: { id: 999999, external_id: "999999", code: "000999", external_types: ["prestacao"], group_name: "", source_data: { name: "Empresa de Integração", document: "00.000.000/0001-00", address: "Rua Teste" }, local_data: {}, data: { name: "Empresa de Integração", document: "00.000.000/0001-00", address: "Rua Teste", email: "", phone: "", contact: "" }, differences: {}, match_status: "equal", contracts: [], version: 1, active: true, last_synced_at: new Date().toISOString() } }));
  await login(page);
  await page.getByRole("button", { name: "Novo atendimento" }).click();
  const localClients = await page.request.get("/api/clients/").then((response) => response.json());
  await page.getByLabel("Cliente", { exact: true }).fill(localClients[0].data.name.slice(0, 8));
  await expect(page.locator(".client-picker-list button").first()).toBeVisible();
  await page.locator(".client-picker-list button").first().click();
  await page.getByLabel("Cliente", { exact: true }).fill("Integração");
  await page.getByRole("button", { name: "Buscar na API" }).click();
  await expect(page.locator(".client-picker-list button").filter({ hasText: "Empresa de Integração" })).toBeVisible();
  await page.locator(".client-picker-list button").filter({ hasText: "Empresa de Integração" }).click();
  await page.getByRole("button", { name: "Trazer para a agenda" }).click();
  await expect(page.getByLabel("Cliente", { exact: true })).toHaveValue("Empresa de Integração");
  await expect(page.getByText("Código da loja: 000999")).toBeVisible();
  await expect(page.getByLabel("Ponto Net: dados conferem na última sincronização")).toBeVisible();
  await page.screenshot({ path: "../.runtime/qa/agenda-store-search.png", fullPage: true });
});

test("settings offers selective and confirmed full customer import", async ({ page }) => {
  await page.route("**/api/store-clients/status/", async (route) => route.fulfill({ json: { configured: true } }));
  await page.route("**/api/store-clients/import-job/", async (route) => route.fulfill({ json: null }));
  await login(page);
  await page.locator("nav").getByRole("button", { name: "Clientes e contratos" }).click();
  await expect(page.getByRole("button", { name: "Novo cliente" })).toHaveCount(0);
  await page.locator("nav").getByRole("button", { name: "Configurações" }).click();
  await expect(page.getByText("API configurada")).toBeVisible();
  await expect(page.getByText("Buscar cliente na API por nome, CPF/CNPJ ou código")).toBeVisible();
  await page.getByRole("button", { name: "Importar todos os clientes" }).click();
  await expect(page.getByText("Confirma a cópia de todos os cadastros da loja para a agenda?")).toBeVisible();
  await page.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(page.getByRole("button", { name: "Importar todos os clientes" })).toBeVisible();
});

test("technician permissions, before/after images and signature closure", async ({
  page,
}) => {
  await login(page);
  const username = `e2e.tech.${Date.now()}`;
  const user = await request(page, "/api/users/", {
    username,
    password: "Senha-e2e-438!",
    first_name: "Técnico Teste",
    role: "technician",
    is_technician: true,
    specialty: "external",
    color: "#1464d8",
    permission_overrides: {},
  });
  const clients = await page.request.get("/api/clients/").then((r) => r.json());
  const services = await page.request
    .get("/api/services/")
    .then((r) => r.json());
  const row = await request(page, "/api/appointments/", {
    client: clients[0].id,
    technician: user.id,
    service: services[0].id,
    starts_at: new Date().toISOString(),
    ends_at: new Date(Date.now() + 3600000).toISOString(),
    description: "Atendimento para testar assinatura e evidências.",
    price: "180.00",
    covered: false,
  });
  await page.getByRole("button", { name: /Administrador/ }).click();
  await expect(
    page.getByRole("heading", { name: "Entrar na agenda" }),
  ).toBeVisible();
  await login(page, username, "Senha-e2e-438!");
  await page.getByRole("button", { name: "Mostrar resumo da equipe" }).click();
  await expect(page.locator(".team-chip")).toHaveCount(1);
  await expect(
    page.locator("nav").getByRole("button", { name: "Usuários e permissões" }),
  ).toHaveCount(0);
  await page
    .locator(".appointment")
    .filter({ hasText: "Atendimento para testar" })
    .count();
  await page.locator(".appointment").first().click();
  await expect(
    page.getByRole("button", { name: "Editar / reagendar" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Cancelar atendimento", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Iniciar deslocamento" }).click();
  await expect(
    page.locator(".detail-overview").getByText("Em deslocamento"),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Iniciar atendimento", exact: true })
    .click();
  await expect(
    page.locator(".detail-overview").getByText("Em atendimento"),
  ).toBeVisible();
  await page.getByRole("button", { name: /Anexos \(/ }).click();
  await page.getByLabel("Tipo da foto").selectOption("before");
  await page
    .locator(".upload-zone input[type=file]")
    .setInputFiles("../logos/Logo 20 Anos Ponto Com.png");
  await expect(page.locator(".attachment-grid article")).toHaveCount(1);
  await page.getByLabel("Tipo da foto").selectOption("after");
  await page
    .locator(".upload-zone input[type=file]")
    .setInputFiles("../logos/Logo 20 Anos Ponto Com.png");
  await expect(page.locator(".attachment-grid article")).toHaveCount(2);
  await page.screenshot({
    path: "../.runtime/qa/attachments.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Atendimento", exact: true }).click();
  await page
    .getByRole("button", { name: "Concluir atendimento", exact: true })
    .click();
  await page
    .getByLabel("Serviço realizado", { exact: true })
    .fill("Manutenção concluída e equipamentos testados.");
  await page
    .getByLabel("Observações internas / problemas / atrasos")
    .fill("Nota interna E2E restrita.");
  await page
    .getByLabel("Nome de quem recebeu o serviço")
    .fill("Recebedor Alternativo");
  await page.getByLabel("Documento do recebedor").fill("52998224725");
  const canvas = page.getByLabel("Área para assinatura");
  await canvas.scrollIntoViewIfNeeded();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + 70);
  await page.mouse.down();
  for (let i = 0; i < 12; i++)
    await page.mouse.move(box.x + 35 + i * 25, box.y + 60 + (i % 2) * 40, {
      steps: 3,
    });
  await page.mouse.up();
  await page.getByRole("button", { name: "Confirmar conclusão" }).click();
  await expect(
    page.locator(".detail-overview").getByText("Concluído", { exact: true }),
  ).toBeVisible();
  const report = await page.request.get(`/reports/${row.id}/`);
  expect(report.status()).toBe(200);
  const html = await report.text();
  expect(html).toContain("Recebedor Alternativo");
  expect(html).not.toContain("Nota interna E2E restrita.");
});
