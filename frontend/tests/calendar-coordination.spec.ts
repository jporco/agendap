import { test, expect } from "@playwright/test";
import { companyHours, outsideWorkHours } from "../src/schedule";
test.use({ baseURL: "http://127.0.0.1:8021" });
async function login(page: any, date = "2030-05-20") {
  await page.goto(`/?date=${date}`);
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const headers = {
    "X-CSRFToken": (await (await page.request.get("/api/session/")).json())
      .csrf,
  };
  return {
    boot,
    headers,
    tech: boot.directory.find((u: any) => u.name === "Android QA"),
  };
}
async function selectClientAndService(page: any, panel: any) {
  const client = (await (await page.request.get("/api/clients/")).json()).find(
    (c: any) => c.code === "QA-ANDROID",
  );
  const service = (
    await (await page.request.get("/api/services/")).json()
  ).find((s: any) => s.name === "Serviço Android QA");
  await panel
    .getByRole("textbox", { name: "Cliente", exact: true })
    .fill(client.data.name);
  await panel
    .locator(".client-picker-list button")
    .filter({ hasText: client.data.name })
    .click();
  await panel
    .getByRole("combobox", { name: "Tipo de serviço" })
    .fill(service.name);
  await panel.getByRole("option", { name: service.name, exact: true }).click();
  return { client, service };
}

test("minimizing keeps fields, photo selection, draft token and allows moving/restoring/closing", async ({
  page,
}) => {
  const { tech } = await login(page);
  await page.getByRole("button", { name: "Agendar", exact: true }).click();
  const panel = page.getByRole("dialog");
  await selectClientAndService(page, panel);
  await panel
    .getByRole("combobox", { name: "Técnico responsável", exact: true })
    .fill(tech.name);
  await panel.getByRole("option", { name: tech.name, exact: true }).click();
  await panel.getByLabel("Horário de início", { exact: true }).fill("15:12");
  await panel
    .getByLabel("O que deve ser feito")
    .fill("QA texto que não pode desaparecer");
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2ZAAAAABJRU5ErkJggg==",
    "base64",
  );
  await panel
    .locator('input[type="file"]')
    .setInputFiles({ name: "foto-qa.png", mimeType: "image/png", buffer: png });
  await expect(panel.locator(".pending-file")).toHaveCount(1);
  const photoUrl = await panel
    .getByRole("img", { name: "Prévia da foto 1", exact: true })
    .getAttribute("src");
  await panel
    .getByLabel("Foto 1 · Descrição (opcional)", { exact: true })
    .fill("Foto mantida ao minimizar");
  let deletes = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/api/booking-drafts/") && r.method() === "DELETE")
      deletes++;
  });
  await panel
    .getByRole("button", { name: "Minimizar agendamento", exact: true })
    .click();
  await expect(panel).not.toBeVisible();
  const dock = page.locator(".minimized-form");
  await expect(dock).toBeVisible();
  await expect.poll(() => deletes).toBeGreaterThan(0);
  const initial = (await dock.boundingBox())!;
  const handle = dock.getByRole("button", {
    name: "Mover agendamento minimizado",
  });
  await handle.hover();
  await page.mouse.down();
  await page.mouse.move(initial.x - 80, initial.y - 70);
  await page.mouse.up();
  expect((await dock.boundingBox())!.y).toBeLessThan(initial.y - 20);
  await dock.getByRole("button", { name: "Restaurar agendamento" }).click();
  await expect(panel.getByLabel("O que deve ser feito")).toHaveValue(
    "QA texto que não pode desaparecer",
  );
  await expect(
    panel.getByLabel("Horário de início", { exact: true }),
  ).toHaveValue("15:12");
  await expect(panel.locator(".pending-file")).toHaveCount(1);
  await expect(
    panel.getByRole("img", { name: "Prévia da foto 1", exact: true }),
  ).toHaveAttribute("src", photoUrl!);
  await expect(
    panel.getByLabel("Foto 1 · Descrição (opcional)", { exact: true }),
  ).toHaveValue("Foto mantida ao minimizar");
  await panel.getByRole("button", { name: "Minimizar agendamento" }).click();
  await dock
    .getByRole("button", { name: "Fechar agendamento minimizado" })
    .click();
  await expect(dock).toHaveCount(0);
  await expect.poll(() => deletes).toBeGreaterThan(0);
});

test("normal/extra technicians sort independently; only extras with jobs auto-appear for selected day", async ({
  page,
}) => {
  const { boot, tech } = await login(page);
  const directory = [
    { ...tech, id: 1101, name: "Elias", is_extra_technician: false },
    { ...tech, id: 1102, name: "Diogo", is_extra_technician: false },
    { ...tech, id: 1103, name: "Késsyo", is_extra_technician: true },
    { ...tech, id: 1104, name: "Ana", is_extra_technician: true },
  ];
  const job = {
    id: 997201,
    identifier: "QAextraauto",
    version: 1,
    status: "scheduled",
    client_name: "Cliente QA",
    client_address: "",
    client_phone: "",
    technician: 1103,
    technician_name: "Késsyo",
    technician_is_extra: true,
    starts_at: "2030-05-20T14:00:00-03:00",
    ends_at: "2030-05-20T15:00:00-03:00",
    price: "0.00",
    attachment_count: 0,
  };
  await page.route("**/api/bootstrap/", (r) =>
    r.fulfill({
      json: {
        ...boot,
        directory,
        user: {
          ...boot.user,
          capabilities: {
            ...boot.user.capabilities,
            schedule_extra_technicians: true,
          },
        },
      },
    }),
  );
  await page.route("**/api/appointments/?**", (r) =>
    r.fulfill({
      json: r.request().url().includes("start=2030-05-20") ? [job] : [],
    }),
  );
  await page.reload();
  const names = page.locator(".schedule-tech-head strong");
  await expect(names).toHaveText(["Diogo", "Elias", "Késsyo"]);
  await page
    .getByRole("button", { name: "Ver técnicos extras", exact: true })
    .click();
  await expect(names).toHaveText(["Diogo", "Elias", "Ana", "Késsyo"]);
  await page
    .getByRole("button", { name: "Ocultar técnicos extras", exact: true })
    .click();
  await expect(names).toHaveText(["Diogo", "Elias", "Késsyo"]);
  await page.route("**/api/appointments/", (r) =>
    r.fulfill({
      status: 201,
      json: { ...job, events: [], created_at: job.starts_at },
    }),
  );
  await page.route(`**/api/appointments/${job.id}/`, (r) =>
    r.fulfill({ json: { ...job, events: [], created_at: job.starts_at } }),
  );
  await page.getByRole("button", { name: "Agendar", exact: true }).click();
  const form = page.getByRole("dialog");
  await selectClientAndService(page, form);
  await form
    .getByRole("combobox", { name: "Técnico responsável", exact: true })
    .fill("Késsyo");
  await form
    .getByRole("option", { name: "Késsyo · técnico extra", exact: true })
    .click();
  await form.getByLabel("Horário de início", { exact: true }).fill("14:00");
  await form
    .getByLabel("O que deve ser feito")
    .fill("QA extra agendado sem ativar exibição de todos");
  await form
    .getByRole("button", { name: "Agendar atendimento", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Atendimento #QAextraauto",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Fechar painel", exact: true })
    .click();
  await expect(names).toHaveText(["Diogo", "Elias", "Késsyo"]);
  await page.getByLabel("Ir para data").fill("2030-05-21");
  await expect(names).toHaveText(["Diogo", "Elias"]);
});

test("live booking balloons stay by bell and detailed notifications use red/yellow with identity", async ({
  page,
}) => {
  const { tech } = await login(page);
  await page.route("**/api/booking-drafts/", (r) =>
    r.fulfill({
      json: [
        {
          token: "QA-live",
          name: "André",
          technician: tech.id,
          technician_name: tech.name,
          client_name: "Cliente já selecionado",
          starts_at: "2030-05-20T14:00:00-03:00",
          ends_at: "2030-05-20T15:00:00-03:00",
        },
      ],
    }),
  );
  await page.route("**/api/notifications/", (r) =>
    r.fulfill({
      json: ["cancelled", "rescheduled", "deleted"].map((kind, i) => ({
        id: 9901 + i,
        kind,
        appointment_id: null,
        message: `QA ${kind}`,
        created_at: "2030-05-20T13:00:00-03:00",
        read: false,
        context: {
          identifier: `QA00${i}`,
          client_name: "Cliente de teste",
          technician_name: tech.name,
          starts_at: "2030-05-20T14:00:00-03:00",
          actor: "André",
          reason: i === 0 ? "Cancelado pelo cliente" : "",
        },
      })),
    }),
  );
  await page.reload();
  await expect(page.locator(".live-booking")).toContainText(
    "André está agendando",
  );
  await expect(page.locator(".live-booking")).toContainText(
    "Cliente já selecionado",
  );
  await page.getByRole("button", { name: "Notificações", exact: true }).click();
  await expect(page.locator(".notice-danger")).toHaveCount(2);
  await expect(page.locator(".notice-warning")).toHaveCount(1);
  await expect(page.locator(".notification").first()).toContainText(
    "#QA000 · Cliente de teste",
  );
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const box = (await page.locator(".notification-popover").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: `../.runtime/qa/calendar-notices-${width}.png`,
    });
  }
});

test("full-day absence hides empty technician; partial absence stays visible and booking asks confirmation", async ({
  page,
}) => {
  const { boot, tech } = await login(page);
  const other = boot.directory.find(
    (u: any) => u.is_technician && u.id !== tech.id,
  );
  const absence = {
    id: 997301,
    version: 1,
    technician: tech.id,
    technician_name: tech.name,
    kind: "leave",
    creator_name: "QA",
    note: "QA",
    starts_at: "2030-05-20T00:00:00-03:00",
    ends_at: "2030-05-21T00:00:00-03:00",
  };
  await page.route("**/api/appointments/?**", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/calendar-blocks/?**", (r) =>
    r.fulfill({
      json: {
        reservations: [],
        absences: [
          absence,
          {
            ...absence,
            id: 997302,
            technician: other.id,
            technician_name: other.name,
            starts_at: "2030-05-20T08:30:00-03:00",
            ends_at: "2030-05-20T12:00:00-03:00",
          },
        ],
      },
    }),
  );
  await page.reload();
  await expect(
    page.locator(".schedule-tech-head strong", { hasText: tech.name }),
  ).toHaveCount(0);
  await expect(page.locator(".absence-slot").first()).toContainText(
    "Indisponível",
  );
  await page.getByRole("button", { name: "Agendar", exact: true }).click();
  const panel = page.getByRole("dialog");
  await selectClientAndService(page, panel);
  await panel
    .getByRole("combobox", { name: "Técnico responsável", exact: true })
    .fill(tech.name);
  await panel.getByRole("option", { name: tech.name, exact: true }).click();
  await panel.getByLabel("Horário de início", { exact: true }).fill("09:00");
  await panel.getByLabel("O que deve ser feito").fill("QA exceção");
  await panel
    .getByRole("button", { name: "Agendar atendimento", exact: true })
    .click();
  await expect(panel.getByRole("alert")).toContainText("não estará disponível");
  await panel.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(panel.getByLabel("O que deve ser feito")).toHaveValue(
    "QA exceção",
  );
});

test("reserve permission enables context menu; reservation converts into appointment without leaving a block", async ({
  page,
}) => {
  test.setTimeout(60000);
  const { boot, headers, tech } = await login(page, "2032-05-17");
  let reservation: any, job: any;
  try {
    expect(
      (
        await page.request.patch(`/api/users/${boot.user.id}/`, {
          headers,
          data: {
            permission_overrides: {
              ...boot.user.permission_overrides,
              reserve_slots: true,
            },
          },
        })
      ).ok(),
    ).toBe(true);
    await page.reload();
    const cell = page
      .locator(".technician-day")
      .filter({
        has: page.locator(".schedule-tech-head strong", { hasText: tech.name }),
      })
      .locator('[data-slot-hour="15:00"]');
    await cell.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Reservar este horário" }).click();
    await page
      .getByRole("dialog")
      .getByLabel("Motivo", { exact: true })
      .fill("Reserva QA convertida em atendimento");
    const result = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/reservations/") &&
        r.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Confirmar reserva", exact: true })
      .click();
    const response = await result;
    expect(response.status()).toBe(201);
    reservation = await response.json();
    const card = page.locator(".reservation-card");
    await expect(card).toContainText("Reserva QA");
    await expect(card).toHaveAttribute("title", new RegExp(reservation.note));
    await expect(card).toHaveAttribute(
      "title",
      new RegExp(reservation.creator_name),
    );
    await page
      .getByRole("button", { name: "Expandir cards da agenda", exact: true })
      .click();
    await expect(card).toContainText("min reservado");
    await card.click();
    await page
      .getByRole("button", { name: "Agendar neste horário", exact: true })
      .click();
    const panel = page.getByRole("dialog");
    await expect(
      panel.getByLabel("Horário de início", { exact: true }),
    ).toHaveValue("15:00");
    await selectClientAndService(page, panel);
    await panel
      .getByLabel("O que deve ser feito")
      .fill("QA reserva convertida");
    const booked = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/appointments/") &&
        r.request().method() === "POST",
    );
    await panel
      .getByRole("button", { name: "Agendar atendimento", exact: true })
      .click();
    const created = await booked;
    expect(created.status()).toBe(201);
    job = await created.json();
    await expect(page.locator(".reservation-card")).toHaveCount(0);
  } finally {
    if (job)
      await page.request.post(`/api/appointments/${job.id}/permanent-delete/`, {
        headers,
        data: {
          version: job.version,
          reason: "QA fim do teste",
        },
      });
    else if (reservation)
      await page.request.delete(`/api/reservations/${reservation.id}/`, {
        headers,
        data: { version: reservation.version },
      });
    await page.request.patch(`/api/users/${boot.user.id}/`, {
      headers,
      data: { permission_overrides: boot.user.permission_overrides },
    });
  }
});

test("company work periods include noon break and closed days without changing legacy defaults", () => {
  const config = {
    agenda_hours: {
      "0": [
        { open: "08:00", close: "12:00", on_call: false },
        { open: "13:00", close: "19:00", on_call: false },
      ],
      "1": [],
    },
  };
  const at = (d: string, h: string) => new Date(`${d}T${h}:00-03:00`);
  expect(
    outsideWorkHours(
      at("2030-05-20", "11:45"),
      at("2030-05-20", "12:15"),
      config,
    ),
  ).toBe(true);
  expect(
    outsideWorkHours(
      at("2030-05-20", "13:00"),
      at("2030-05-20", "14:00"),
      config,
    ),
  ).toBe(false);
  expect(
    outsideWorkHours(
      at("2030-05-21", "08:00"),
      at("2030-05-21", "09:00"),
      config,
    ),
  ).toBe(true);
  expect(
    companyHours({ week_start: "09:00", week_end: "18:00" })["0"][0].open,
  ).toBe("09:00");
});

test("cancellation attribution and complete history show readable before/after and reasons", async ({
  page,
}) => {
  await login(page, "2026-10-10");
  const all = await (
    await page.request.get("/api/appointments/?start=2026-10-10&end=2026-10-12")
  ).json();
  const base = all.find((a: any) => a.status === "completed");
  const job = {
    ...base,
    id: 997601,
    identifier: "QAhistory",
    status: "cancelled",
    cancel_reason: "Resolvido remotamente",
    events: [
      {
        id: 1,
        kind: "updated",
        actor_name: "André",
        at: "2026-10-10T10:00:00-03:00",
        note: "",
      },
      {
        id: 2,
        kind: "rescheduled",
        actor_name: "Lua",
        at: "2026-10-10T10:05:00-03:00",
        note: "Mudança de horário",
      },
      {
        id: 3,
        kind: "cancelled",
        actor_name: "André",
        at: "2026-10-10T10:10:00-03:00",
        note: "Resolvido remotamente",
      },
    ],
  };
  await page.route(`**/api/appointments/${job.id}/`, (r) =>
    r.fulfill({ json: job }),
  );
  await page.route(`**/api/appointments/${job.id}/history/`, (r) =>
    r.fulfill({
      json: [
        {
          id: 1,
          actor: "Lua",
          action: "updated",
          at: "2026-10-10T10:05:00-03:00",
          details: {
            before: { description: "Solicitação anterior" },
            after: { description: "Solicitação corrigida" },
            changes: {
              description: {
                before: "Solicitação anterior",
                after: "Solicitação corrigida",
              },
            },
            reason: "Confirmado com o cliente",
          },
        },
      ],
    }),
  );
  await page.route("**/api/appointments/?**", (r) =>
    r.fulfill({ json: [job] }),
  );
  await page.reload();
  await page
    .getByRole("button", { name: "Pesquisar e filtrar", exact: true })
    .click();
  await page
    .getByLabel("Filtrar status", { exact: true })
    .selectOption("cancelled");
  await page
    .getByRole("button", {
      name: `Abrir atendimento #${job.identifier}: ${job.client_name}`,
      exact: true,
    })
    .click();
  const detail = page.getByRole("dialog");
  await expect(detail.locator(".activity-summary")).toHaveCount(0);
  await detail.getByRole("button", { name: "Histórico", exact: true }).click();
  const history = detail.locator(".appointment-history");
  await expect(history).toContainText("André");
  await expect(history).toContainText("Reagendado");
  await expect(history).toContainText(
    "Solicitação anterior → Solicitação corrigida",
  );
  await expect(history).toContainText("Confirmado com o cliente");
  await history.screenshot({ path: "../.runtime/qa/calendar-history.png" });
});

test("company editor reuses weekday/period groups; folga tab can create and withdraw partial absence", async ({
  page,
}) => {
  const { tech } = await login(page);
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .getByRole("button", { name: "Configurações", exact: true })
    .click();
  await expect(page.locator(".client-hours-editor")).toBeVisible();
  await expect(
    page.getByLabel("Permitir agendamentos sobrepostos para técnico", {
      exact: true,
    }),
  ).not.toBeChecked();
  await expect(
    page.getByLabel("Permitir agendamentos sobrepostos para veículo", {
      exact: true,
    }),
  ).not.toBeChecked();
  await page.screenshot({ path: "../.runtime/qa/calendar-company-hours.png" });
  await page
    .getByRole("button", { name: "Usuários e permissões", exact: true })
    .first()
    .click();
  await page.getByRole("tab", { name: "Folgas / férias", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Técnico / usuário", exact: true })
    .selectOption(String(tech.id));
  await page.getByLabel("De", { exact: true }).fill("2033-06-14");
  await page.getByLabel("Até (inclusive)", { exact: true }).fill("2033-06-14");
  await page
    .getByRole("combobox", { name: "Período do dia", exact: true })
    .selectOption("morning");
  await page
    .getByLabel("Observação", { exact: true })
    .fill("QA ausência parcial");
  const saved = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/absences/") && r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Registrar folga / férias", exact: true })
    .click();
  expect((await saved).status()).toBe(201);
  const row = page.getByRole("row").filter({ hasText: "QA ausência parcial" });
  await expect(row).toContainText(tech.name);
  await page.screenshot({ path: "../.runtime/qa/calendar-absences.png" });
  await row.getByRole("button", { name: "Retirar", exact: true }).click();
  await row
    .getByRole("button", { name: "Confirmar retirada", exact: true })
    .click();
  await expect(row).toHaveCount(0);
});
