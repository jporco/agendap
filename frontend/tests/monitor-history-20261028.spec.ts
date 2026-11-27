import { test, expect, type Page } from "@playwright/test";
import { hasScheduleShift } from "../src/displayInterval";
import { historyEntries } from "../src/appointmentHistory";
import type { Event } from "../src/types";
test.use({ baseURL: "http://127.0.0.1:8021" });
const out = "../.runtime/monitor-history-20261028";
async function login(page: Page) {
  await page.route("**/api/dispatch-notices/", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/team-messages/alerts/", (r) =>
    r.fulfill({ json: { results: [], has_more: false } }),
  );
  await page.goto("/?date=2030-05-20&view=day");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
}
async function fixture(page: Page) {
  await login(page);
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const originals = await (await page.request.get("/api/appointments/")).json();
  const tech = boot.directory.find((r: any) => r.is_technician && !r.is_extra_technician);
  const base = {
    ...originals[0],
    id: 988211,
    identifier: "VISUAL-QA",
    status: "completed",
    technician: tech.id,
    technician_name: tech.name,
    partner_ids: [],
    partner_names: [],
    client_name: "Cliente de conferência",
    client_code: "000123",
    description:
      "Conferir conexão e substituir cabo de rede.\nManter comunicação com o responsável.",
    resolution: "Cabo substituído e conexão validada.",
    internal_notes: "Retorno combinado com o responsável.",
    starts_at: "2030-05-20T09:00:00-03:00",
    ends_at: "2030-05-20T11:00:00-03:00",
    work_started_at: "2030-05-20T10:00:00-03:00",
    completed_at: "2030-05-20T12:00:00-03:00",
    occupied_until: "2030-05-20T12:00:00-03:00",
    sync_issues: [],
    events: [],
    mobile_deliveries: [],
    device_status: {},
    pending_attachment_count: 0,
    client_business_hours_enabled: false,
  };
  await page.route("**/api/bootstrap/", (r) =>
    r.fulfill({ json: { ...boot, directory: [tech] } }),
  );
  const blocks = { reservations: [], absences: [], holidays: [] };
  await page.route("**/api/appointments/?**", (r) => {
    const query = new URL(r.request().url()).searchParams;
    return r.fulfill({ json: query.get("with_blocks") === "1"
      ? { appointments: [base], blocks }
      : [base] });
  });
  await page.route(`**/api/appointments/${base.id}/`, (r) =>
    r.fulfill({ json: base }),
  );
  await page.route(`**/api/appointments/${base.id}/attachments/`, (r) =>
    r.fulfill({ json: [] }),
  );
  await page.route("**/api/calendar-blocks/?**", (r) =>
    r.fulfill({ json: blocks }),
  );
  return { boot, tech, base };
}
test("horários reais ficam no agendamento, inclusive em dias diferentes", async ({ page }) => {
  const { base } = await fixture(page);
  const row = { ...base, events: undefined };
  const blocks = { reservations: [], absences: [], holidays: [] };
  await page.route("**/api/appointments/?**", (route) =>
    route.fulfill({ json: { appointments: [row], blocks } }),
  );
  let completedAt: string | null = "2030-05-22T16:39:00-03:00";
  await page.route(`**/api/appointments/${base.id}/`, (route) =>
    route.fulfill({
      json: {
        ...base,
        work_started_at: "2030-05-21T16:32:00-03:00",
        completed_at: completedAt,
        status: completedAt ? "completed" : "working",
      },
    }),
  );
  await page.reload();
  const open = page.getByRole("button", {
    name: `Abrir atendimento #${base.identifier}: ${base.client_name}`,
    exact: true,
  });
  await open.click();
  const facts = page.locator(".appointment-detail .detail-facts > div");
  const schedule = facts.first().locator("strong");
  await expect(schedule).toHaveText(
    "20/05/2030, 09:00 — 11:00 ( 21/05 . 16:32 - 22/05 . 16:39 )",
  );
  await expect(facts.nth(1)).toContainText("Técnico responsável");
  expect((await facts.first().boundingBox())!.y).toBe((await facts.nth(1).boundingBox())!.y);
  await page.keyboard.press("Escape");
  await expect(facts).toHaveCount(0);
  completedAt = null;
  await open.click();
  await expect(schedule).toHaveText("20/05/2030, 09:00 — 11:00 ( 21/05 . 16:32 )");
});

test("borda depende do início e respeita 15 minutos em ambos os sentidos", () => {
  const row = {
    starts_at: "2030-05-20T09:00:00-03:00",
    ends_at: "2030-05-20T11:00:00-03:00",
    status: "completed",
    work_started_at: "2030-05-20T09:15:00-03:00",
    completed_at: "2030-05-20T11:00:00-03:00",
  };
  expect(hasScheduleShift(row)).toBe(false);
  expect(
    hasScheduleShift({ ...row, work_started_at: "2030-05-20T08:45:00-03:00" }),
  ).toBe(false);
  expect(
    hasScheduleShift({ ...row, work_started_at: "2030-05-20T09:15:01-03:00" }),
  ).toBe(true);
  expect(
    hasScheduleShift({ ...row, work_started_at: "2030-05-20T08:44:59-03:00" }),
  ).toBe(true);
  expect(
    hasScheduleShift({ ...row, completed_at: "2030-05-20T12:00:00-03:00" }),
  ).toBe(false);
  expect(hasScheduleShift({ ...row, status: "working" })).toBe(false);
  expect(hasScheduleShift({ ...row, work_started_at: null })).toBe(false);
  expect(hasScheduleShift({ ...row, completed_at: "invalid" })).toBe(false);
  expect(
    hasScheduleShift({ ...row, completed_at: "2030-05-20T07:00:00-03:00" }),
  ).toBe(false);
});
test("histórico combina cada edição uma vez e preserva repetições legítimas no mesmo minuto", () => {
  const e = (id: number, at: string) => ({
    id,
    kind: "rescheduled",
    actor_name: "Gerência",
    at,
    note: "",
    latitude: null,
    longitude: null,
    accuracy: null,
  });
  const a = (id: number, at: string) => ({
    id,
    action: "update",
    actor: "Gerência",
    at,
    details: { after: { ends_at: at } },
  });
  const entries = historyEntries(
    [e(1, "2030-05-20T10:00:00Z"), e(2, "2030-05-20T10:00:03Z")] as Event[],
    [
      a(10, "2030-05-20T10:00:00.030Z"),
      a(11, "2030-05-20T10:00:03.030Z"),
      { ...a(12, "2030-05-20T10:02:00Z"), action: "discount" },
    ],
  );
  expect(entries).toHaveLength(3);
  expect(entries[0].audit?.id).toBe(10);
  expect(entries[1].audit?.id).toBe(11);
  expect(entries[2].audit?.id).toBe(12);
});
test("sincronização tardia une evento original e auditoria do recebimento", () => {
  const event = {
    id: 1,
    kind: "completed",
    actor_name: "Técnico",
    at: "2030-05-20T10:00:00Z",
    received_at: "2030-05-20T18:00:00Z",
    note: "Finalizado offline",
    latitude: null,
    longitude: null,
    accuracy: null,
  };
  const audit = {
    id: 2,
    action: "completed",
    actor: "Técnico",
    at: "2030-05-20T18:00:00.020Z",
    details: {},
  };
  const rows = historyEntries([event], [audit]);
  expect(rows).toHaveLength(1);
  expect(rows[0].at).toBe(event.at);
  expect(rows[0].audit?.id).toBe(2);
});

for (const theme of ["light", "dark"]) {
  test(`duração manual preservada, relógio circular exato, cancelar e Escape seguros ${theme}`, async ({
    page,
  }) => {
    await login(page);
    const services = await (await page.request.get("/api/services/")).json();
    await page.route("**/api/services/", (r) =>
      r.fulfill({
        json: [
          {
            ...services[0],
            id: 9881,
            name: "Serviço curto QA",
            duration: 10,
            price: "50",
            active: true,
          },
          {
            ...services[0],
            id: 9882,
            name: "Serviço longo QA",
            duration: 180,
            price: "150",
            active: true,
          },
        ],
      }),
    );
    await page.evaluate((t) => localStorage.setItem("agenda-theme", t), theme);
    await page.reload();
    await page.getByRole("button", { name: "Agendar", exact: true }).click();
    const form = page.getByRole("dialog", {
      name: "Novo atendimento",
      exact: true,
    });
    const duration = form.getByRole("combobox", {
      name: "Duração prevista",
      exact: true,
    });
    await duration.fill("00:30");
    await duration.press("Tab");
    const service = form.getByRole("combobox", {
      name: "Tipo de serviço",
      exact: true,
    });
    for (const name of ["Serviço curto QA", "Serviço longo QA"]) {
      await service.fill(name);
      await page.getByRole("option", { name, exact: true }).click();
      await expect(duration).toHaveValue("00:30");
    }
    const input = form.getByLabel("Horário de início", { exact: true });
    await input.fill("16:22");
    await form
      .getByRole("button", { name: "Selecionar horário no relógio" })
      .click();
    const clock = page.getByRole("dialog", {
      name: "Selecionar horário",
      exact: true,
    });
    await expect(clock).toBeVisible();
    await expect(clock.locator("output")).toHaveText("16:22");
    const minutes = clock.getByRole("slider", { name: "Minutos", exact: true });
    await minutes.focus();
    await minutes.press("ArrowUp");
    await expect(clock.locator("output")).toHaveText("16:23");
    await expect(input).toHaveValue("16:22");
    await clock.getByRole("button", { name: "Cancelar", exact: true }).click();
    await expect(input).toHaveValue("16:22");
    await expect(form).toBeVisible();
    await form
      .getByRole("button", { name: "Selecionar horário no relógio" })
      .click();
    const face = clock.locator(".clock-face");
    const box = (await face.boundingBox())!;
    // Both circular rings are selected using actual pointer coordinates.
    const clickRing = async (n: number, count: number, radius: number) =>
      page.mouse.click(
        box.x + box.width / 2 + Math.sin((n / count) * Math.PI * 2) * radius,
        box.y + box.height / 2 - Math.cos((n / count) * Math.PI * 2) * radius,
      );
    await clickRing(8, 24, 121);
    await clickRing(35, 60, 78);
    await expect(clock.locator("output")).toHaveText("08:35");
    await page.screenshot({ path: `${out}/clock-${theme}.png` });
    await clock.getByRole("button", { name: "Aplicar horário" }).click();
    await expect(input).toHaveValue("08:35");
    await expect(duration).toHaveValue("00:30");
    await form
      .getByRole("button", { name: "Selecionar horário no relógio" })
      .click();
    await page.keyboard.press("Escape");
    await expect(clock).toBeHidden();
    await expect(form).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await form
      .getByRole("button", { name: "Selecionar horário no relógio" })
      .click();
    await expect(clock).toBeVisible();
    const r = (await clock.boundingBox())!;
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(390);
    expect(r.y + r.height).toBeLessThanOrEqual(844);
  });
  test(`histórico único e atendimento compacto ${theme}`, async ({ page }) => {
    const { base } = await fixture(page);
    const at = "2030-05-20T10:00:00-03:00";
    base.status = "scheduled";
    base.work_started_at = null;
    base.completed_at = null;
    base.created_at = "2030-05-20T08:00:00-03:00";
    base.creator_name = "Gerência QA";
    base.events = [
      {
        id: 1,
        kind: "scheduled",
        actor_name: "Gerência QA",
        at: base.created_at,
        note: "",
        latitude: null,
        longitude: null,
        accuracy: null,
      },
      {
        id: 2,
        kind: "rescheduled",
        actor_name: "Gerência QA",
        at,
        note: "Término previsto: 10:00 → 11:00\nCliente pediu horário posterior",
        latitude: null,
        longitude: null,
        accuracy: null,
      },
    ] as any;
    await page.route(`**/api/appointments/${base.id}/history/`, (r) =>
      r.fulfill({
        json: [
          {
            id: 91,
            actor: "Gerência QA",
            action: "update",
            at,
            details: {
              before: {
                ends_at: "2030-05-20T10:00:00-03:00",
                description: "Mesmo texto",
              },
              after: { ends_at: base.ends_at, description: "Mesmo texto" },
            },
          },
          {
            id: 90,
            actor: "Gerência QA",
            action: "schedule",
            at: base.created_at,
            details: {},
          },
        ],
      }),
    );
    await page.evaluate((t) => localStorage.setItem("agenda-theme", t), theme);
    await page.reload();
    await page
      .getByRole("button", {
        name: `Abrir atendimento #${base.identifier}: ${base.client_name}`,
        exact: true,
      })
      .click();
    const detail = page.locator(".appointment-detail");
    await expect(detail).toBeVisible();
    await expect(detail.locator(".detail-facts > div").first().locator("strong"))
      .toHaveText("20/05/2030, 09:00 — 11:00");
    await expect(detail.locator(".activity-summary")).toHaveCount(0);
    await expect(detail).not.toContainText("Reagendamento por");
    await expect(
      detail.getByRole("heading", { name: "O que deve ser feito" }),
    ).toBeVisible();
    await expect(
      detail.getByRole("heading", { name: "Serviço realizado" }),
    ).toBeVisible();
    await page.screenshot({ path: `${out}/detail-${theme}.png` });
    await detail
      .getByRole("button", { name: "Histórico", exact: true })
      .click();
    await expect(detail.locator(".history-event")).toHaveCount(2);
    await expect(detail).toContainText("Cliente pediu horário posterior");
    await expect(detail.locator(".audit-details").last()).toContainText(
      "Fim previsto",
    );
    await expect(detail).not.toContainText("Mesmo texto");
    await expect(detail.locator(".appointment-audit-trail")).toHaveCount(0);
    await page.screenshot({ path: `${out}/history-${theme}.png` });
  });
  test(`borda por mudança real no monitor e agenda, faixa e presença expiram ${theme}`, async ({
    page,
  }) => {
    const { base, tech } = await fixture(page);
    base.sync_issues = [{
      operation: "qa-shift",
      kind: "transition",
      user: tech.name,
      message: "Conferência QA",
      last_seen: base.completed_at,
      details: { requested_status: "completed" },
    }] as any;
    await page.evaluate((t) => localStorage.setItem("agenda-theme", t), theme);
    await page.reload();
    await expect(page.locator(".has-schedule-shift")).toHaveCount(1);
    await page.getByRole("button", {
      name: `Abrir atendimento #${base.identifier}: ${base.client_name}`,
      exact: true,
    }).click();
    const detail = page.locator(".appointment-detail");
    await expect(detail.locator(".detail-facts > div")).toHaveCount(4);
    await expect(detail.locator(".detail-facts > div").first().locator("strong"))
      .toHaveText("20/05/2030, 09:00 — 11:00 ( 10:00-12:00 )");
    await detail.screenshot({ path: `${out}/detail-times-${theme}.png` });
    await page.evaluate(
      (t) => localStorage.setItem("agenda-monitor-theme", t),
      theme,
    );
    let drafts: any[] = [];
    await page.route("**/api/booking-drafts/", (r) =>
      r.fulfill({ json: drafts }),
    );
    await page.route("**/api/agenda-activity/", (r) =>
      r.fulfill({
        json: [
          {
            id: 1,
            received_at: new Date().toISOString(),
            kind: "working",
            at: "2030-05-20T10:00:00-03:00",
            actor: "Técnico QA",
            identifier: base.identifier,
            client_name: base.client_name,
            technician_name: tech.name,
            starts_at: base.starts_at,
          },
        ],
      }),
    );
    await page.goto("/monitor");
    if (await page.locator(".monitor-login").isVisible()) {
      await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
      await page
        .getByLabel("Senha", { exact: true })
        .fill("QA-only-admin-439482!");
      await page.getByRole("button", { name: "Entrar", exact: true }).click();
    }
    await expect(page.locator(".monitor-top")).toBeVisible();
    const date = page.getByRole("textbox", { name: "Data", exact: true });
    await date.fill("20/05/2030");
    await date.press("Enter");
    const card = page.locator(".monitor-card.has-schedule-shift");
    await expect(card).toHaveCount(1);
    expect(
      await card.evaluate((e) => getComputedStyle(e, "::before").animationName),
    ).toBe("execution-shift");
    expect(await card.evaluate(e => getComputedStyle(e, "::after").animationName)).toBe("sync-border-turn");
    await expect(card.locator(".sync-indicator")).toHaveCount(1);
    await card.hover();
    await expect(page.getByRole("tooltip")).toContainText("R: 20/05/2030, 10:00");
    await page.mouse.move(2, 2);
    await expect(page.locator(".monitor-ticker")).toContainText(
      base.identifier,
    );
    await page.getByRole("button", { name: "Pausar acontecimentos" }).click();
    await expect(page.locator(".monitor-ticker")).toHaveClass(/is-paused/);
    drafts = [
      {
        token: "other",
        name: "Gerência QA",
        technician: tech.id,
        technician_name: tech.name,
        client_name: "Cliente em agendamento",
        starts_at: base.starts_at,
        ends_at: base.ends_at,
        expires_at: new Date(Date.now() + 90000).toISOString(),
      },
    ];
    await expect(page.locator(".monitor-booking-current")).toBeVisible({
      timeout: 12000,
    });
    await page.locator(".monitor-booking-current").hover();
    await expect(
      page.getByRole("tooltip", { name: "Agendamentos em andamento" }),
    ).toContainText("Cliente em agendamento");
    await page.screenshot({ path: `${out}/monitor-${theme}.png` });
    drafts = [
      { ...drafts[0], expires_at: new Date(Date.now() - 1000).toISOString() },
    ];
    await expect(page.locator(".monitor-booking-current")).toHaveCount(0, {
      timeout: 12000,
    });
    await expect(page.locator(".monitor-ticker")).toBeVisible();
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(
      await card.evaluate((e) => getComputedStyle(e, "::before").animationName),
    ).toBe("execution-shift");
    expect(
      await page
        .locator(".monitor-ticker-track")
        .evaluate((e) => getComputedStyle(e).animationName),
    ).toBe("monitor-news");
    expect(await card.evaluate(e=>getComputedStyle(e,"::after").animationName)).toBe("sync-border-turn");
    await page.locator(".monitor-ticker-track").evaluate(e=>e.dispatchEvent(new AnimationEvent("animationend",{animationName:"monitor-news",bubbles:true})));
    await expect(page.locator(".monitor-ticker-track")).toHaveClass(/is-held/);
  });
}
