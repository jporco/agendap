import { test, expect } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });

const reportRow = (id: number, extra: any = {}) => ({
  id,
  identifier: `00260${id}`,
  client: "Clínica São João",
  technician_id: 901,
  technician: "Diogo",
  service: "Visita técnica",
  starts_at: "2026-10-14T15:00:00-03:00",
  status: "scheduled",
  price: "180.00",
  vehicle: "",
  travel_minutes: null,
  service_minutes: null,
  delay_minutes: 0,
  internal_notes: "",
  creator_name: "Lua",
  created_at: "2026-10-14T13:00:00-03:00",
  ...extra,
});
const auditRow = (id: number, extra: any = {}) => ({
  id,
  actor: "Giovani",
  action: "schedule",
  entity: "Appointment",
  entity_id: 901,
  appointment_identifier: "0026022",
  at: "2026-10-14T13:54:00-03:00",
  details: {
    starts_at: "2026-10-14T15:00:00-03:00",
    identifier: "0026022",
    client_name: "Clínica São João",
    technician_name: "Diogo",
  },
  context: {
    client_name: "Clínica São João",
    technician_name: "Diogo",
    starts_at: "2026-10-14T15:00:00-03:00",
  },
  ...extra,
});
async function openReports(
  page: any,
  rows = [
    reportRow(22),
    reportRow(21, {
      client: "Coopersul",
      status: "cancelled",
      technician_id: 902,
      technician: "Elias",
      starts_at: "2026-10-13T10:00:00-03:00",
    }),
  ],
) {
  await page.route("**/api/reports/?**", (route: any) =>
    route.fulfill({ json: { rows, emails: [], smtp_configured: true } }),
  );
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Agendar", exact: true }),
  ).toBeVisible();
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.count()) await menu.click();
  await page
    .getByRole("button", { name: "Ordens de Serviço", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Ordens de Serviço", exact: true }),
  ).toBeVisible();
}

test("operations combine filters without losing options, summaries or CSV selection", async ({
  page,
}) => {
  await openReports(page);
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await expect(page.locator("tbody tr").first()).toContainText("0026022");
  await page.getByLabel("Cliente", { exact: true }).fill("clinica sao");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page
    .getByRole("combobox", { name: "Técnico", exact: true })
    .selectOption("901");
  await page
    .getByRole("combobox", { name: "Status", exact: true })
    .selectOption("scheduled");
  await page.getByLabel("Pesquisar", { exact: true }).fill("#0026022");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exportar CSV", exact: true }).click();
  const stream = await (await download).createReadStream();
  let csv = "";
  for await (const chunk of stream!) csv += chunk.toString();
  expect(csv).toContain("0026022");
  expect(csv).not.toContain("Coopersul");
  await page
    .getByRole("button", { name: "Limpar filtros", exact: true })
    .click();
  await expect(page.locator("tbody tr")).toHaveCount(2);
});

test("audit and operation summary translate synchronization; details never display raw JSON", async ({
  page,
}) => {
  const rows = [
    reportRow(22, {
      activity: {
        count: 2,
        changes: [
          {
            kind: "mobile_sync_decision",
            actor_name: "Administrador",
            at: "2026-10-13T18:36:00-03:00",
            note: "Cancelado",
          },
          {
            kind: "mobile_sync_archive_confirmed",
            actor_name: "Diogo",
            at: "2026-10-13T18:37:00-03:00",
            note: "",
          },
        ],
      },
    }),
  ];
  await page.route("**/api/audit/?**", (route) =>
    route.fulfill({
      json: [
        auditRow(3),
        auditRow(2, {
          action: "apply_store_client",
          entity: "Client",
          entity_id: 29,
          appointment_identifier: null,
          context: { record_name: "Cliente da loja" },
          details: { fields: null, external_id: "1768" },
        }),
        auditRow(1, {
          action: "mobile_sync_decision",
          details: {
            action: "archive",
            reason: "Cancelado",
            guard: { version: 3 },
            operation: "uuid",
          },
        }),
      ],
    }),
  );
  await openReports(page, rows);
  const summary = page.locator(".activity-summary");
  await expect(summary).toContainText(
    "Arquivamento no celular confirmado por Diogo",
  );
  await expect(summary.locator("span").nth(1)).toContainText("Arquivamento");
  await expect(summary).not.toContainText("mobile_sync_");
  await page.getByRole("tab", { name: "Auditoria", exact: true }).click();
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await expect(page.locator("tbody")).toContainText(
    "Atualização com dados da loja",
  );
  await page.getByText("Ver alteração", { exact: true }).first().click();
  await expect(page.locator(".audit-details").first()).toContainText(
    "14/10/2026, 15:00",
  );
  await expect(page.locator("pre")).toHaveCount(0);
  await expect(page.locator("tbody")).not.toContainText('"starts_at"');
  await page.locator("tbody tr").nth(1).getByText("Ver alteração").click();
  await expect(page.locator("tbody tr").nth(1)).toContainText(
    "Código de vínculo na loja",
  );
  await page.locator("tbody tr").nth(2).getByText("Ver alteração").click();
  await expect(page.locator("tbody tr").nth(2)).toContainText(
    "Manter servidor e arquivar no celular",
  );
  await page.screenshot({ path: "../.runtime/qa/audit-readable-dark.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  const closeMenu = page.getByRole("button", {
    name: "Ocultar menu",
    exact: true,
  });
  if (await page.locator(".sidebar.open").count()) await closeMenu.click();
  await expect(page.locator(".sidebar")).toHaveAttribute("inert", "");
  await expect(page.locator(".sidebar")).toHaveCSS("width", "0px");
  const filters = page.locator(".report-filters");
  await expect(filters.getByLabel("Pesquisar")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: "../.runtime/qa/audit-filters-mobile.png" });
});

test("audit pagination retains all filters and searches translated actions on the server", async ({
  page,
}) => {
  const requests: URL[] = [];
  await page.route("**/api/audit/?**", (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    return route.fulfill({
      json: url.searchParams.has("offset")
        ? [auditRow(1)]
        : Array.from({ length: 200 }, (_, i) => auditRow(201 - i)),
    });
  });
  await openReports(page);
  await page.getByLabel("De", { exact: true }).fill("2026-10-13");
  await page.getByLabel("Até", { exact: true }).fill("2026-10-14");
  await page
    .getByRole("combobox", { name: "Técnico", exact: true })
    .selectOption("901");
  await page.getByLabel("Cliente", { exact: true }).fill("clinica");
  await page
    .getByRole("combobox", { name: "Status", exact: true })
    .selectOption("cancelled");
  await page.getByLabel("Pesquisar", { exact: true }).fill("Cancelamento");
  await page.waitForTimeout(300);
  await page.getByRole("tab", { name: "Auditoria", exact: true }).click();
  await expect(page.locator("tbody tr")).toHaveCount(200);
  await page
    .getByRole("button", { name: "Carregar mais alterações", exact: true })
    .click();
  await expect(page.locator("tbody tr")).toHaveCount(201);
  const params = requests.at(-1)!.searchParams;
  expect(params.get("offset")).toBe("200");
  expect(params.get("technician")).toBe("901");
  expect(params.get("client")).toBe("clinica");
  expect(params.get("status")).toBe("cancelled");
  expect(params.get("start")).toBe("2026-10-13");
  expect(params.get("end")).toBe("2026-10-15");
  expect(params.get("actions")).toContain("cancel");
  await expect(
    page.getByRole("button", { name: "Carregar mais alterações", exact: true }),
  ).toHaveCount(0);
});

test("old in-flight audit pages cannot override a new search", async ({
  page,
}) => {
  let release: (() => void) | undefined;
  let oldPageStarted = false;
  await page.route("**/api/audit/?**", async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.has("offset")) {
      oldPageStarted = true;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await route.fulfill({ json: [auditRow(333)] }).catch(() => {});
    } else
      await route.fulfill({
        json:
          url.searchParams.get("q") === "Elias"
            ? [auditRow(444, { actor: "Elias" })]
            : Array.from({ length: 200 }, (_, i) => auditRow(201 - i)),
      });
  });
  await openReports(page);
  await page.getByRole("tab", { name: "Auditoria", exact: true }).click();
  await expect(page.locator("tbody tr")).toHaveCount(200);
  await page
    .getByRole("button", { name: "Carregar mais alterações", exact: true })
    .click();
  await expect.poll(() => oldPageStarted).toBe(true);
  await page.getByLabel("Pesquisar", { exact: true }).fill("Elias");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  release!();
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.locator("tbody")).toContainText("Elias");
});
