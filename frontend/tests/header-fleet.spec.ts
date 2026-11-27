import { test, expect, type Page } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
async function login(page: Page) {
  await page.clock.setFixedTime("2026-10-23T12:00:00-03:00");
  await page.route("**/api/team-messages/alerts/", (r) =>
    r.fulfill({ json: { results: [], has_more: false } }),
  );
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
}
for (const width of [1440, 1100, 390])
  test(`presença centralizada sem cobrir aviso do celular em ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const at = "2026-10-26T17:00:00-03:00";
    await page.route("**/api/booking-drafts/", (r) =>
      r.fulfill({
        json: [
          {
            token: "qa-center",
            name: "André de Farias",
            technician: 1,
            technician_name: "Elias Garcia Silva",
            client_name: "Escola QA · Cliente completo",
            starts_at: at,
            ends_at: at,
          },
        ],
      }),
    );
    await page.route("**/api/dispatch-notices/", (r) =>
      r.fulfill({
        json: [
          {
            id: "qa-phone",
            appointment: 1,
            technician: 1,
            technician_name: "Técnico QA",
            message: "Solicitação pelo celular",
            created_at: at,
            device_created_at: at,
            context: {
              identifier: "QA",
              client_name: "Cliente QA",
              starts_at: at,
            },
            state: "pending",
          },
        ],
      }),
    );
    await login(page);
    const presence = page.getByRole("region", {
      name: "Agendamentos em edição",
    });
    await expect(presence).toContainText("André de Farias está agendando");
    await expect(
      page.getByRole("button", { name: "Aceitar", exact: true }),
    ).toBeVisible();
    const p = (await presence.boundingBox())!,
      header = (await page.locator(".topbar").boundingBox())!,
      notice = (await page.locator(".office-dispatch-notices").boundingBox())!;
    expect(
      Math.abs(p.x + p.width / 2 - (header.x + header.width / 2)),
    ).toBeLessThan(2);
    expect(
      p.x >= notice.x + notice.width ||
        p.x + p.width <= notice.x ||
        p.y + p.height <= notice.y ||
        p.y >= notice.y + notice.height,
    ).toBeTruthy();
    expect(p.y + p.height).toBeLessThanOrEqual(header.y + header.height);
    await page.screenshot({
      path: `../.runtime/header-fleet-20261023/presence-${width}.png`,
      fullPage: false,
    });
    await page
      .getByRole("button", { name: "Notificações", exact: true })
      .click();
    await expect(
      page.locator(".notification-popover .live-booking"),
    ).toHaveCount(0);
  });
test("exclusão usa confirmação do sistema, volta preserva edição e versão é enviada", async ({
  page,
}) => {
  let removed = false;
  const car = {
    id: 9911042,
    name: "Montana QA",
    plate: "QADEL42",
    active: true,
    maintenance: false,
    version: 7,
    state: "available",
    holder: null,
    notes: "",
    brand: "",
    odometer: 1234,
    next_maintenance_km: null,
  };
  await page.route("**/api/dispatch-notices/", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/fleet/", (r) =>
    r.fulfill({
      json: {
        enabled: true,
        vehicles: removed ? [] : [car],
        own: null,
        requests: [],
        items: { oil: "Óleo" },
        positions: {},
        users: [],
        checklist_policy: {
          checklist_required: false,
          transfer_checklist_required: false,
          pass_checklist_required: false,
        },
      },
    }),
  );
  await page.route("**/api/fleet/vehicles/9911042/", (r) => {
    expect(r.request().method()).toBe("DELETE");
    expect(r.request().postDataJSON()).toEqual({ version: 7 });
    removed = true;
    return r.fulfill({ json: { id: car.id, version: 8, deleted: true } });
  });
  page.on("dialog", () => {
    throw new Error("Não usar confirmação do navegador");
  });
  await login(page);
  const open = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await open.isVisible()) await open.click();
  await page
    .locator(".sidebar")
    .getByRole("button", { name: /^Frota/ })
    .click();
  await page
    .getByRole("button", { name: "Editar veículo", exact: true })
    .click();
  await page
    .getByLabel("Nome do veículo", { exact: true })
    .fill("Rascunho preservado");
  await page
    .getByRole("button", { name: "Apagar veículo", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Voltar à edição", exact: true }),
  ).toBeFocused();
  await page
    .getByRole("button", { name: "Voltar à edição", exact: true })
    .click();
  await expect(page.getByLabel("Nome do veículo", { exact: true })).toHaveValue(
    "Rascunho preservado",
  );
  expect(removed).toBe(false);
  await page
    .getByRole("button", { name: "Apagar veículo", exact: true })
    .click();
  await page.screenshot({
    path: "../.runtime/header-fleet-20261023/delete-confirm.png",
  });
  await page
    .getByRole("button", { name: "Confirmar exclusão", exact: true })
    .click();
  await expect.poll(() => removed).toBe(true);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Editar veículo", exact: true }),
  ).toHaveCount(0);
});
