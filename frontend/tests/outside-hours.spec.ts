import { test, expect } from "@playwright/test";
import {
  hourRange,
  outsideWorkHours,
  outsideWorkHoursMessage,
} from "../src/schedule";

test.use({ baseURL: "http://127.0.0.1:8021" });
const hours = {
  week_start: "08:00",
  week_end: "19:00",
  saturday_start: "08:00",
  saturday_end: "12:00",
  sunday_start: null,
  sunday_end: null,
};
const at = (day: string, time: string) => new Date(`${day}T${time}:00-03:00`);

test("closed days and outside hours retain cards; whole interval defines the warning", () => {
  expect(hourRange("2029-12-16", hours, [])).toEqual([]);
  expect(
    hourRange("2029-12-16", hours, [
      {
        starts_at: "2029-12-16T14:15:00-03:00",
        ends_at: "2029-12-16T15:15:00-03:00",
      },
    ]),
  ).toEqual([14, 15]);
  expect(
    hourRange("2029-12-17", hours, [
      {
        starts_at: "2029-12-17T20:00:00-03:00",
        ends_at: "2029-12-17T21:00:00-03:00",
      },
    ]),
  ).toContain(20);
  for (const [day, start, end, outside] of [
    ["2029-12-17", "08:00", "19:00", false],
    ["2029-12-17", "07:59", "09:00", true],
    ["2029-12-17", "18:30", "19:01", true],
    ["2029-12-15", "11:00", "12:00", false],
    ["2029-12-15", "11:30", "12:30", true],
    ["2029-12-16", "14:00", "15:00", true],
  ] as const)
    expect(outsideWorkHours(at(day, start), at(day, end), hours)).toBe(outside);
  expect(
    outsideWorkHours(
      at("2029-12-17", "18:00"),
      at("2029-12-18", "09:00"),
      hours,
    ),
  ).toBe(true);
});

test("Sunday confirmation cancels without saving, preserves input and shows the confirmed card", async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.goto("/?date=2029-12-16");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Agendar", exact: true }),
  ).toBeVisible();
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const settings = await (await page.request.get("/api/settings/")).json();
  const headers = {
    "X-CSRFToken": (await (await page.request.get("/api/session/")).json())
      .csrf,
  };
  const clients = await (await page.request.get("/api/clients/")).json();
  const client = clients.find((row: any) => row.code === "QA-ANDROID");
  const services = await (await page.request.get("/api/services/")).json();
  const service = services.find(
    (row: any) => row.name === "Serviço Android QA",
  );
  const tech = boot.directory.find((row: any) => row.name === "Android QA");
  let job: any;
  let posts = 0;
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname === "/api/appointments/" &&
      request.method() === "POST"
    )
      posts++;
  });
  try {
    expect(
      (
        await page.request.patch("/api/settings/", {
          headers,
          data: { sunday_start: null, sunday_end: null },
        })
      ).ok(),
    ).toBe(true);
    await page.reload();
    await expect(
      page.getByText("Sem expediente neste dia", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Agendar", exact: true }).click();
    let panel = page.getByRole("dialog");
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
    await panel
      .getByRole("option", { name: service.name, exact: true })
      .click();
    await panel.getByRole("combobox",{name:"Técnico responsável",exact:true}).fill(tech.name);
    await panel.getByRole("option",{name:tech.name,exact:true}).click();
    await panel.getByLabel("Horário de início").fill("14:00");
    await panel
      .getByLabel("O que deve ser feito")
      .fill("QA expediente excepcional");
    await panel
      .getByRole("button", { name: "Agendar atendimento", exact: true })
      .click();
    await expect(
      panel.getByText(outsideWorkHoursMessage, { exact: true }),
    ).toBeVisible();
    expect(posts).toBe(0);
    await page.setViewportSize({ width: 390, height: 800 });
    await panel.screenshot({
      path: test.info().outputPath("outside-hours-confirmation-narrow.png"),
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await panel.getByRole("button", { name: "Cancelar", exact: true }).click();
    await expect(panel.getByLabel("O que deve ser feito")).toHaveValue(
      "QA expediente excepcional",
    );
    await expect(panel.getByLabel("Horário de início")).toHaveValue("14:00");
    await panel
      .getByRole("button", { name: "Agendar atendimento", exact: true })
      .click();
    const saved = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/appointments/" &&
        response.request().method() === "POST",
    );
    await panel
      .getByRole("button", { name: "Confirmar agendamento", exact: true })
      .click();
    const response = await saved;
    expect(response.status()).toBe(201);
    job = await response.json();
    expect(posts).toBe(1);
    await expect(
      page.getByRole("heading", {
        name: `Atendimento #${job.identifier}`,
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Fechar painel", exact: true })
      .first()
      .click();
    await expect(
      page.getByText("Sem expediente neste dia", { exact: true }),
    ).toHaveCount(0);
    const card = page.getByRole("button", {
      name: `Abrir atendimento #${job.identifier}: ${job.client_name}`,
      exact: true,
    });
    for (const view of ["Dia", "Semana", "Mês"]) {
      await page.getByRole("button", { name: view, exact: true }).click();
      await expect(card).toBeVisible();
    }
    await page.getByRole("button", { name: "Dia", exact: true }).click();
    await card.click();
    await page
      .getByRole("button", { name: "Editar / reagendar", exact: true })
      .click();
    panel = page.getByRole("dialog");
    await panel
      .getByLabel("O que deve ser feito")
      .fill("QA somente descrição sem nova confirmação");
    let updated = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/api/appointments/${job.id}/` &&
        response.request().method() === "PATCH",
    );
    await panel
      .getByRole("button", { name: "Salvar alterações", exact: true })
      .click();
    expect((await updated).status()).toBe(200);
    await expect(
      page
        .getByRole("dialog")
        .getByText("QA somente descrição sem nova confirmação", {
          exact: true,
        }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Editar / reagendar", exact: true })
      .click();
    panel = page.getByRole("dialog");
    await panel.getByLabel("Horário de início").fill("10:00");
    await panel
      .getByRole("button", { name: "Salvar alterações", exact: true })
      .click();
    await expect(
      panel.getByText(outsideWorkHoursMessage, { exact: true }),
    ).toBeVisible();
    await panel.getByRole("button", { name: "Cancelar", exact: true }).click();
    const unchanged = await (
      await page.request.get(`/api/appointments/${job.id}/`)
    ).json();
    expect(new Date(unchanged.starts_at).getTime()).toBe(
      at("2029-12-16", "14:00").getTime(),
    );
    await panel
      .getByRole("button", { name: "Salvar alterações", exact: true })
      .click();
    updated = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/api/appointments/${job.id}/` &&
        response.request().method() === "PATCH",
    );
    await panel
      .getByRole("button", { name: "Confirmar agendamento", exact: true })
      .click();
    expect((await updated).status()).toBe(200);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Fechar painel", exact: true })
      .click();
    await page.screenshot({
      path: test.info().outputPath("closed-day-with-appointment.png"),
      fullPage: true,
    });
  } finally {
    test.setTimeout(90000);
    if (job) {
      const current = await (
        await page.request.get(`/api/appointments/${job.id}/`)
      ).json();
      expect(
        (
          await page.request.post(
            `/api/appointments/${job.id}/permanent-delete/`,
            {
              headers,
              data: { version: current.version },
            },
          )
        ).status(),
      ).toBe(204);
    }
    expect(
      (
        await page.request.patch("/api/settings/", {
          headers,
          data: {
            sunday_start: settings.sunday_start,
            sunday_end: settings.sunday_end,
          },
        })
      ).ok(),
    ).toBe(true);
  }
});

test("unavailable hours stay absent and recorded outside-hours bookings require confirmation", async ({
  page,
}) => {
  await page.route("**/api/dispatch-notices/",r=>r.fulfill({json:[]}));
  await page.route("**/api/team-messages/alerts/",r=>r.fulfill({json:{results:[]}}));
  await page.goto("/?date=2029-12-16");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Agendar", exact: true }),
  ).toBeVisible();
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const tech = boot.directory.find((row: any) => row.name === "Android QA");
  boot.company.sunday_start = boot.company.sunday_end = null;
  const jobs = [14, 16].map((hour, i) => ({
    id: 990501 + i,
    identifier: `QAtravel${i}`,
    version: 1,
    status: "scheduled",
    technician: tech.id,
    technician_name: tech.name,
    technician_color: tech.color,
    technician_is_extra: false,
    client_name: `Cliente QA ${i}`,
    starts_at: `2029-12-16T${hour}:00:00-03:00`,
    ends_at: `2029-12-16T${hour + 1}:00:00-03:00`,
    service_minutes: 60,
    attachment_count: 0,
  }));
  await page.route("**/api/bootstrap/", (route) =>
    route.fulfill({ json: boot }),
  );
  await page.route("**/api/appointments/?**", (route) =>
    route.fulfill({ json: jobs }),
  );
  let patches = 0,
    swaps = 0;
  await page.route("**/api/appointments/990501/", (route) => {
    patches++;
    return route.fulfill({ json: jobs[0] });
  });
  await page.route("**/api/appointments/swap/", (route) => {
    swaps++;
    return route.fulfill({ json: jobs });
  });
  await page.reload();
  const first = page.locator(".appointment").filter({
    has: page.getByRole("button", {
      name: "Abrir atendimento #QAtravel0: Cliente QA 0",
      exact: true,
    }),
  });
  const second = page.locator(".appointment").filter({
    has: page.getByRole("button", {
      name: "Abrir atendimento #QAtravel1: Cliente QA 1",
      exact: true,
    }),
  });
  await expect(page.locator('.schedule-cell[data-slot-hour="15:00"]')).toHaveCount(0);
  await page.getByRole("button",{name:"Semana",exact:true}).click();
  const destination = page.locator(".week-day.is-sat > header");
  await first.dragTo(destination);
  let panel = page.getByRole("dialog");
  await expect(
    panel.getByText(outsideWorkHoursMessage, { exact: true }),
  ).toBeVisible();
  expect(patches).toBe(0);
  await panel.getByRole("button", { name: "Cancelar", exact: true }).click();
  expect(patches).toBe(0);
  await first.dragTo(destination);
  await panel
    .getByRole("button", { name: "Confirmar reagendamento", exact: true })
    .click();
  await expect(panel).toHaveCount(0);
  expect(patches).toBe(1);
  await page.getByRole("button",{name:"Dia",exact:true}).click();
  await first.dragTo(second);
  panel = page.getByRole("dialog");
  await panel
    .getByRole("button", { name: "Inverter atendimentos", exact: true })
    .click();
  await expect(
    panel.getByText(outsideWorkHoursMessage, { exact: true }),
  ).toBeVisible();
  expect(swaps).toBe(0);
  await panel
    .getByRole("button", {
      name: "Confirmar troca fora da jornada",
      exact: true,
    })
    .click();
  await expect(panel).toHaveCount(0);
  expect(swaps).toBe(1);
});

test("extra with appointment on a closed day auto-appears without changing permissions", async ({
  page,
}) => {
  await page.route("**/api/dispatch-notices/",r=>r.fulfill({json:[]}));
  await page.route("**/api/team-messages/alerts/",r=>r.fulfill({json:{results:[]}}));
  await page.goto("/?date=2029-12-16");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Agendar", exact: true }),
  ).toBeVisible();
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const tech = boot.directory.find((row: any) => row.name === "Android QA");
  tech.is_extra_technician = true;
  boot.user.capabilities.schedule_extra_technicians = true;
  boot.company.sunday_start = boot.company.sunday_end = null;
  await page.route("**/api/bootstrap/", (route) =>
    route.fulfill({ json: boot }),
  );
  await page.route("**/api/appointments/?**", (route) =>
    route.fulfill({
      json: [
        {
          id: 990401,
          identifier: "QAextra",
          version: 1,
          status: "scheduled",
          technician: tech.id,
          technician_name: tech.name,
          technician_color: tech.color,
          technician_is_extra: true,
          client_name: "Cliente QA extra",
          starts_at: "2029-12-16T14:00:00-03:00",
          ends_at: "2029-12-16T15:00:00-03:00",
          service_minutes: 60,
          attachment_count: 0,
        },
      ],
    }),
  );
  await page.reload();
  await expect(
    page.getByText("Sem expediente neste dia", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText("1 atendimento de técnico extra oculto neste dia."),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: "Abrir atendimento #QAextra: Cliente QA extra",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Ver técnicos extras", exact: true }),
  ).toBeVisible();
});
