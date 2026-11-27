import { test, expect } from "@playwright/test";
import { durationPresets, parseDuration } from "../src/duration";

test.use({ baseURL: "http://127.0.0.1:8021", hasTouch: true });

test("duration parser accepts whole minutes only within one minute to twelve hours", () => {
  for (const [text, minutes] of [
    ["00:01", 1],
    ["00:12", 12],
    ["01:30", 90],
    ["12:00", 720],
  ] as const)
    expect(parseDuration(text)).toBe(minutes);
  for (const text of [
    "00:00",
    "00:60",
    "12:01",
    "-1:00",
    "0:2",
    "abc",
    "1 hora",
    "",
  ])
    expect(parseDuration(text)).toBeNull();
});

async function login(page: any, date = "2030-05-20") {
  await page.route("**/api/dispatch-notices/", (route: any) =>
    route.fulfill({ json: [] }),
  );
  await page.route("**/api/team-messages/alerts/", (route: any) =>
    route.fulfill({ json: { results: [], has_more: false } }),
  );
  await page.goto(`/?date=${date}`);
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
}

test("custom duration keeps typed HH:MM, offers presets, validates and persists twelve minutes", async ({
  page,
}) => {
  test.setTimeout(60000);
  await login(page);
  const headers = {
    "X-CSRFToken": (await (await page.request.get("/api/session/")).json())
      .csrf,
  };
  const clients = await (await page.request.get("/api/clients/")).json();
  const client = clients.find((row: any) => row.code === "QA-ANDROID");
  const service = (
    await (await page.request.get("/api/services/")).json()
  ).find((row: any) => row.name === "Serviço Android QA");
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const tech = boot.directory.find((row: any) => row.name === "Android QA");
  let job: any;
  try {
    await page.getByRole("button", { name: "Agendar", exact: true }).click();
    const panel = page.getByRole("dialog");
    const duration = panel.getByRole("combobox", {
      name: "Duração prevista",
      exact: true,
    });
    await expect(duration).toHaveValue("1 hora");
    await panel
      .getByRole("textbox", { name: "Cliente", exact: true })
      .fill(client.data.name);
    await panel
      .locator(".client-picker-list button")
      .filter({ hasText: client.data.name })
      .click();
    await panel
      .getByRole("combobox", { name: "Tipo de serviço" })
      .fill("android qa");
    await panel
      .getByRole("option", { name: service.name, exact: true })
      .click();
    await panel
      .getByRole("combobox", { name: "Técnico responsável", exact: true })
      .fill(tech.name);
    await panel.getByRole("option", { name: tech.name, exact: true }).click();
    await panel.getByLabel("Horário de início").fill("09:00");
    await panel
      .getByLabel("O que deve ser feito")
      .fill("QA duração personalizada de doze minutos");
    await panel
      .getByRole("button", { name: "Mostrar durações predefinidas" })
      .click();
    await expect(
      panel
        .getByRole("listbox", { name: "Durações predefinidas" })
        .getByRole("option"),
    ).toHaveCount(durationPresets.length);
    await panel.getByRole("option", { name: "2 horas", exact: true }).click();
    await expect(duration).toHaveValue("2 horas");
    await duration.fill("00:60");
    expect(
      await duration.evaluate((element: HTMLInputElement) =>
        element.checkValidity(),
      ),
    ).toBe(false);
    await panel
      .getByRole("button", { name: "Agendar atendimento", exact: true })
      .click();
    await expect(panel).toBeVisible();
    await duration.fill("00:12");
    await duration.press("Tab");
    await expect(duration).toHaveValue("00:12");
    await panel.screenshot({
      path: test.info().outputPath("custom-duration.png"),
    });
    const result = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/appointments/") &&
        response.request().method() === "POST",
    );
    await panel
      .getByRole("button", { name: "Agendar atendimento", exact: true })
      .click();
    const response = await result;
    expect(response.status(), await response.text()).toBe(201);
    job = await response.json();
    expect((Date.parse(job.ends_at) - Date.parse(job.starts_at)) / 60000).toBe(
      12,
    );
    await expect(
      page.getByRole("heading", {
        name: `Atendimento #${job.identifier}`,
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Fechar painel", exact: true })
      .click();
    await page
      .getByRole("button", {
        name: `Abrir atendimento #${job.identifier}: ${job.client_name}`,
        exact: true,
      })
      .click();
    await page
      .getByRole("button", { name: "Editar / reagendar", exact: true })
      .click();
    await expect(
      page.getByRole("combobox", { name: "Duração prevista", exact: true }),
    ).toHaveValue("12 minutos");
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
  }
});

for (const theme of ["light", "dark"]) {
  test(`single-line default with local-only hover, keyboard dismissal, expanding and touch (${theme})`, async ({
    page,
  }) => {
    await login(page);
    const boot = await (await page.request.get("/api/bootstrap/")).json();
    const tech = boot.directory.find((row: any) => row.name === "Android QA");
    const samples = await (await page.request.get("/api/appointments/")).json();
    const sample = await (
      await page.request.get(`/api/appointments/${samples[0].id}/`)
    ).json();
    const job = {
      ...sample,
      id: 998101,
      identifier: "QAcompact",
      version: 1,
      status: "working",
      client_name: "Cliente de nome longo para testar balão e limite dos cards",
      client_code: "005670",
      client_address:
        "Rua de teste com endereço completo e nome muito longo, 123",
      client_business_hours_enabled: true,
      client_business_hours: {
        "0": [{ open: "09:00", close: "17:00", on_call: false }],
      },
      technician: tech.id,
      technician_name: tech.name,
      technician_color: tech.color,
      starts_at: "2030-05-20T09:00:00-03:00",
      ends_at: "2030-05-20T09:12:00-03:00",
      work_started_at: "2030-05-20T09:00:00-03:00",
      occupied_until: "2030-05-20T09:12:00-03:00",
      creator_name: "Administrador QA",
      service_name: "Serviço do teste",
      description: "Verificar o notebook e instalar impressora.",
      resolution: "Impressora instalada e testada.",
      internal_notes: "Detalhe interno do teste.",
      price: "180.00",
      attachment_count: 2,
      pending_attachment_count: 1,
    };
    await page.route("**/api/appointments/?**", (route) =>
      route.fulfill({ json: [job] }),
    );
    await page.route(`**/api/appointments/${job.id}/`, (route) =>
      route.fulfill({ json: job }),
    );
    await page.evaluate(
      (value) => localStorage.setItem("agenda-theme", value),
      theme,
    );
    await page.reload();
    const auto = page.getByLabel("Auto · 7s");
    if (await auto.count()) await auto.uncheck();
    let requests = 0;
    page.on("request", (request) => {
      if (request.url().includes("/api/")) requests++;
    });
    for (const view of ["Dia", "Semana", "Mês"]) {
      await page.getByRole("button", { name: view, exact: true }).click();
      const card = page.locator(".appointment").filter({
        has: page.getByRole("button", {
          name: `Abrir atendimento #${job.identifier}: ${job.client_name}`,
          exact: true,
        }),
      });
      await expect(card).toHaveClass(/simplified-event/);
      await expect(
        card.locator(
          ".event-time, .event-bottom, .event-address, .event-service",
        ),
      ).toHaveCount(0);
      expect((await card.boundingBox())!.height).toBeLessThanOrEqual(35);
      const before = await card.boundingBox();
      // Focus uses the same balloon as hover without a server request.
      await card.locator(".event-open").focus();
      const balloon = page.getByRole("tooltip", {
        name: "Resumo do atendimento #QAcompact",
      });
      await expect(balloon).toBeVisible();
      await expect(balloon).toContainText(job.client_address);
      await expect(balloon).toContainText(job.description);
      await expect(balloon).toContainText(job.resolution);
      await expect(balloon).toContainText(job.creator_name);
      await page.keyboard.press("Escape");
      await expect(balloon).toHaveCount(0);
      // The inline time moves the clock toward the card center on narrow columns.
      // Hover the card edge, not the independent business-hours control.
      await card.hover({
        position: { x: before!.width - 8, y: before!.height / 2 },
      });
      await expect(balloon).toBeVisible();
      await balloon.hover();
      await page.waitForTimeout(250);
      await expect(balloon).toBeVisible();
      expect(await card.boundingBox()).toEqual(before);
      const bounds = (await balloon.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(1440);
      await page.screenshot({
        path: test.info().outputPath(`compact-${theme}-${view}.png`),
      });
      await page.keyboard.press("Escape");
      await page
        .getByRole("button", { name: "Expandir cards da agenda" })
        .click();
      await expect(card).not.toHaveClass(/simplified-event/);
      await expect(card.locator(".event-time")).toBeVisible();
      await page
        .getByRole("button", { name: "Recolher cards da agenda" })
        .click();
    }
    // Navigation between views has its existing fetch; opening a balloon has none.
    const idleRequests = requests;
    await page.locator(".appointment .event-open").focus();
    await expect(page.getByRole("tooltip")).toBeVisible();
    expect(requests).toBe(idleRequests);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Dia", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 720 });
    const card = page.locator(".appointment");
    await card.dispatchEvent("pointerenter", { pointerType: "touch" });
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await card.locator(".event-open").tap({ position: { x: 3, y: 3 } });
    await expect(
      page.getByRole("heading", {
        name: "Atendimento #QAcompact",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await page
      .getByRole("button", { name: "Fechar painel", exact: true })
      .click();
    await page.reload();
    await expect(page.locator(".appointment")).toHaveClass(/simplified-event/);
  });
}
