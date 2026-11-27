import { test, expect, type Page } from "@playwright/test";
import {
  displayInterval,
  hasScheduleShift,
  shiftedEndpoints,
} from "../src/displayInterval";
test.use({ baseURL: "http://127.0.0.1:8021" });
const base = {
  starts_at: "2030-05-20T09:00:00-03:00",
  ends_at: "2030-05-20T10:00:00-03:00",
  status: "completed",
  work_started_at: "2030-05-20T09:10:00-03:00",
  completed_at: "2030-05-20T10:10:00-03:00",
};
test("tolerância estrita por extremidade e planejamento imutável", () => {
  expect(hasScheduleShift(base)).toBe(false);
  expect(displayInterval(base).starts_at).toBe(
    new Date(base.starts_at).toISOString(),
  );
  const late = { ...base, work_started_at: "2030-05-20T09:16:00-03:00" };
  expect(shiftedEndpoints(late)).toEqual({ start: true, end: false });
  expect(displayInterval(late, true)).toEqual({
    starts_at: base.starts_at,
    ends_at: base.ends_at,
  });
  expect(displayInterval(late).ends_at).toBe(
    new Date(base.ends_at).toISOString(),
  );
  expect(late.starts_at).toBe(base.starts_at);
});
async function setup(page: Page, readonly = false) {
  await page.route("**/api/team-messages/alerts/", (r) =>
    r.fulfill({ json: { results: [] } }),
  );
  await page.route("**/api/dispatch-notices/", (r) => r.fulfill({ json: [] }));
  await page.goto("/?date=2030-05-20");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const person = boot.directory.find(
    (x: any) => x.is_technician && !x.is_extra_technician,
  );
  const job = {
    ...(await (await page.request.get("/api/appointments/")).json())[0],
    ...base,
    id: 999117,
    identifier: "QA117",
    technician: person.id,
    technician_name: person.name,
    partner_ids: [],
    partner_names: [],
    client_name: "Cliente verificado QA117",
    client_code: "QA117",
    work_started_at: "2030-05-20T09:16:00-03:00",
    attachment_count: 0,
    device_status: {},
    sync_issues: [],
  };
  await page.route("**/api/bootstrap/", (r) =>
    r.fulfill({
      json: {
        ...boot,
        directory: [person],
        user: {
          ...boot.user,
          read_only: readonly,
          capabilities: {
            ...boot.user.capabilities,
            reserve_slots: true,
            create_appointments: true,
            receive_dispatch_notices: true,
          },
        },
        company: {
          ...boot.company,
          agenda_hours: {
            "0": [{ open: "08:00", close: "18:00", on_call: false }],
          },
        },
      },
    }),
  );
  const appointments = [
    job,
    {
      ...job,
      id: 999118,
      identifier: "QA118",
      client_name: "Tolerância QA118",
      starts_at: "2030-05-20T11:00:00-03:00",
      ends_at: "2030-05-20T12:00:00-03:00",
      work_started_at: "2030-05-20T11:10:00-03:00",
      completed_at: "2030-05-20T12:10:00-03:00",
    },
  ];
  await page.route("**/api/appointments/?**", (r) => {
    const query = new URL(r.request().url()).searchParams;
    return r.fulfill({
      json:
        query.get("with_blocks") === "1"
          ? {
              appointments,
              blocks: { reservations: [], absences: [], holidays: [] },
            }
          : appointments,
    });
  });
  await page.route("**/api/agenda-overview/", (r) =>
    r.fulfill({
      json: {
        scheduled: { total: 3, days: ["2030-05-21", "2030-05-22"] },
        open: { total: 2, days: ["2030-05-19", "2030-05-20"] },
      },
    }),
  );
  await page.route("**/api/calendar-blocks/?**", (r) =>
    r.fulfill({ json: { reservations: [], absences: [] } }),
  );
  await page.route("**/api/booking-drafts/", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/agenda-activity/", (r) => r.fulfill({ json: [] }));
  await page.reload();
  await expect(page.locator(".day-board")).toBeVisible();
  await page.getByLabel("Atualização automática da agenda").uncheck();
  return { boot, person, job };
}
test("R preservado por usuário, relógios e borda respeitam 15min em dia semana mês", async ({
  page,
}, info) => {
  const { boot } = await setup(page);
  const card = page.locator(".appointment").filter({
    has: page.getByRole("button", {
      name: "Abrir atendimento #QA117: Cliente verificado QA117",
      exact: true,
    }),
  });
  await expect(card).toContainText("09:16");
  await expect(card.locator(".time-shift")).toHaveCount(1);
  await expect(
    page
      .locator(".appointment")
      .filter({ hasText: "Tolerância QA118" })
      .locator(".time-shift"),
  ).toHaveCount(0);
  const R = page.getByRole("button", {
    name: "Manter posições originalmente agendadas",
    exact: true,
  });
  await R.click();
  await expect(R).toHaveAttribute("aria-pressed", "true");
  await expect(card).toContainText("09:00");
  expect(
    (await page.context().cookies()).find(
      (x) => x.name === `agenda_positions_${boot.user.id}`,
    )?.value,
  ).toBe("planned");
  await page.reload();
  await expect(R).toHaveAttribute("aria-pressed", "true");
  await R.click();
  await expect(card).toContainText("09:16");
  for (const view of ["Semana", "Mês"]) {
    await page.getByRole("button", { name: view, exact: true }).click();
    await expect(card).toContainText("09:16");
    await expect(card.locator(".time-shift")).toHaveCount(1);
    await page.screenshot({ path: info.outputPath(`agenda117-${view}.png`) });
  }
});
test("contadores alternam dias independentemente sem abrir agendamento", async ({
  page,
}) => {
  await setup(page);
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  const scheduled = page.getByRole("button", {
      name: "3 atendimentos agendados ainda não iniciados; ir para o próximo dia",
    }),
    open = page.getByRole("button", {
      name: "2 atendimentos iniciados e em aberto; ir para o próximo dia",
    });
  await expect(scheduled).toBeVisible();
  await scheduled.click();
  await expect(page.getByLabel("Ir para data")).toHaveValue("2030-05-21");
  await scheduled.click();
  await expect(page.getByLabel("Ir para data")).toHaveValue("2030-05-22");
  await open.click();
  await expect(page.getByLabel("Ir para data")).toHaveValue("2030-05-19");
  await scheduled.click();
  await expect(page.getByLabel("Ir para data")).toHaveValue("2030-05-21");
  await open.click();
  await expect(page.getByLabel("Ir para data")).toHaveValue("2030-05-20");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
for (const width of [1440, 390])
  test(`monitor calendário acessível e somente leitura ${width}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await setup(page, true);
    let calls = 0;
    await page.route("**/api/agenda-availability/?**", (r) => {
      calls++;
      const month = new URL(r.request().url()).searchParams.get("month")!;
      return r.fulfill({
        json: {
          month,
          days: Array.from({ length: 31 }, (_, i) => ({
            date: `${month}-${String(i + 1).padStart(2, "0")}`,
            available: i % 2 === 0,
            free_slots: i % 2 === 0 ? 4 : 0,
          })),
        },
      });
    });
    await page.route("**/api/fleet/", (r) =>
      r.fulfill({ json: { enabled: true, vehicles: [] } }),
    );
    await page.route("**/api/monitor/weather/", (r) =>
      r.fulfill({ json: { available: false } }),
    );
    await page.goto("/monitor");
    await expect(page.locator(".monitor-top")).toBeVisible();
    await page
      .getByRole("button", { name: "Abrir calendário de disponibilidade" })
      .click();
    const dialog = page.getByRole("dialog", { name: "Calendário da agenda" });
    await expect(
      dialog.locator(".calendar-date.has-space").first(),
    ).toBeVisible();
    await expect(
      dialog.locator(".calendar-date.is-full").first(),
    ).toBeVisible();
    expect(calls).toBe(1);
    const selected = dialog
      .locator(".calendar-date")
      .filter({ hasText: /^1$/ });
    await selected.focus();
    await selected.press("ArrowRight");
    await expect(
      dialog.locator(".calendar-date").filter({ hasText: /^2$/ }),
    ).toBeFocused();
    const box = await dialog.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: info.outputPath(`monitor117-${width}.png`) });
    await dialog.locator(".calendar-date").filter({ hasText: /^2$/ }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(".monitor-free button")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
test("somente visualização também retira ações no detalhe e preserva consulta", async ({
  page,
}) => {
  await setup(page, true);
  const card = page.locator(".appointment").filter({
    has: page.getByRole("button", {
      name: "Abrir atendimento #QA117: Cliente verificado QA117",
      exact: true,
    }),
  });
  await card
    .getByRole("button", {
      name: "Abrir atendimento #QA117: Cliente verificado QA117",
      exact: true,
    })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("button", {
      name: /Editar|reagendar|Cancelar atendimento|Corrigir|Adicionar foto|Alterar tipo/,
    }),
  ).toHaveCount(0);
  await expect(dialog).toContainText("Cliente verificado QA117");
});
