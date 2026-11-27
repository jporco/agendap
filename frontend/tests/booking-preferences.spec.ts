import { test, expect } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:8021" });

async function login(page: any) {
  await page.goto("/?date=2029-11-12");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  return {
    "X-CSRFToken": (await (await page.request.get("/api/session/")).json())
      .csrf,
  };
}

test("client default service, searchable picker, optional multiple extras and numbering", async ({
  page,
}) => {
  test.setTimeout(60000);
  const headers = await login(page);
  const clients = await (await page.request.get("/api/clients/")).json();
  const client = clients.find((row: any) => row.code === "QA-ANDROID");
  const services = await (await page.request.get("/api/services/")).json();
  const service = services.find(
    (row: any) => row.name === "Serviço Android QA",
  );
  const settings = await (await page.request.get("/api/settings/")).json();
  let job: any;
  try {
    await expect(page.locator(".time-axis, .schedule-gutter")).toHaveCount(0);
    for (const row of await page.locator(".day-row").all()) {
      const tracks = await row.evaluate(
        (node) => getComputedStyle(node).gridTemplateColumns.split(" ").length,
      );
      expect(tracks).toBe(
        await row.locator(":scope > .technician-day").count(),
      );
    }
    await page
      .getByRole("button", { name: "Clientes e contratos", exact: true })
      .click();
    await page
      .getByRole("button", { name: `Abrir ${client.data.name}`, exact: true })
      .click();
    let panel = page.getByRole("dialog");
    const enabled = panel.getByLabel("Definir serviço cobrado padrão");
    await enabled.check();
    const preferred = panel.getByRole("combobox", {
      name: "Serviço padrão deste cliente",
    });
    await preferred.fill("android qa");
    await panel
      .getByRole("option", { name: service.name, exact: true })
      .click();
    await panel.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(panel).toHaveCount(0);
    const savedClient = await (
      await page.request.get(`/api/clients/${client.id}/`)
    ).json();
    expect(savedClient.default_service).toBe(service.id);
    await page
      .getByRole("button", { name: "Configurações", exact: true })
      .click();
    await page
      .getByRole("button", {
        name: "Identificação de atendimento",
        exact: true,
      })
      .click();
    const count = page.getByLabel("Iniciar contador a partir de");
    await expect(count).toHaveValue(String(settings.appointment_counter));
    await expect(
      page.getByText(
        `Próximo atendimento: #${settings.appointment_prefix}${String(settings.appointment_counter + 1).padStart(7, "0")}`,
        { exact: true },
      ),
    ).toBeVisible();
    await page.getByRole("button", { name: /^Agenda(?: \d+)?$/ }).click();
    await page.getByRole("button", { name: "Agendar", exact: true }).click();
    panel = page.getByRole("dialog");
    await expect(panel.getByLabel("Descrição do valor extra 1")).toHaveCount(0);
    const customer = panel.getByRole("textbox", {
      name: "Cliente",
      exact: true,
    });
    await customer.fill(client.data.name);
    await panel
      .locator(".client-picker-list button")
      .filter({ hasText: client.data.name })
      .click();
    await expect(
      panel.getByRole("combobox", { name: "Tipo de serviço" }),
    ).toHaveValue(service.name);
    await panel
      .getByRole("combobox", { name: "Tipo de serviço" })
      .fill("servico android");
    await expect(
      panel.getByRole("option", { name: service.name }),
    ).toBeVisible();
    await panel
      .getByRole("combobox", { name: "Tipo de serviço" })
      .press("ArrowDown");
    await panel
      .getByRole("combobox", { name: "Tipo de serviço" })
      .press("Enter");
    await expect(
      panel.getByRole("combobox", { name: "Tipo de serviço" }),
    ).toHaveValue(service.name);
    const boot = await (await page.request.get("/api/bootstrap/")).json();
    const tech = boot.directory.find((row: any) => row.name === "Android QA");
    await panel
      .getByRole("combobox", { name: "Técnico responsável", exact: true })
      .fill(tech.name);
    await panel.getByRole("option", { name: tech.name, exact: true }).click();
    await panel.getByLabel("Data", { exact: true }).fill("2029-11-12");
    await panel.getByLabel("Horário de início").fill("09:00");
    await panel
      .getByLabel("O que deve ser feito")
      .fill("Validar padrão e duas cobranças extras QA");
    for (const [i, description, amount] of [
      [1, "Peça QA", "22.50"],
      [2, "Material QA", "5.00"],
    ] as const) {
      await panel
        .getByRole("button", { name: "Adicionar valor extra", exact: true })
        .click();
      await panel
        .getByLabel(`Descrição do valor extra ${i}`, { exact: true })
        .fill(description);
      await panel
        .getByLabel(`Valor extra ${i} (R$)`, { exact: true })
        .fill(amount);
    }
    for (const theme of ["light", "dark"]) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      const labels = panel
        .locator(".booking-extra-row")
        .first()
        .locator("input");
      const first = await labels.nth(0).boundingBox();
      const second = await labels.nth(1).boundingBox();
      expect(Math.abs(first!.y - second!.y)).toBeLessThan(2);
      await panel.screenshot({
        path: `../.runtime/qa/booking-preferences-${theme}.png`,
      });
    }
    const responsePromise = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/appointments/") &&
        response.request().method() === "POST",
    );
    await panel
      .getByRole("button", { name: "Agendar atendimento", exact: true })
      .click();
    const response = await responsePromise;
    expect(response.status()).toBe(201);
    job = await response.json();
    expect(job.identifier).toBe(
      `${settings.appointment_prefix}${String(settings.appointment_counter + 1).padStart(7, "0")}`,
    );
    expect(job.charges.map((charge: any) => charge.label)).toEqual([
      "Peça QA",
      "Material QA",
    ]);
    await expect(
      page.getByRole("heading", {
        name: `Atendimento #${job.identifier}`,
        exact: true,
      }),
    ).toBeVisible();
    const report = await page.request.get(`/reports/${job.id}/?internal=1`);
    expect(report.status()).toBe(200);
    expect(await report.text()).toContain(
      `Documento vinculado ao atendimento #${job.identifier}`,
    );
    expect(await report.text()).toContain(
      `Ordem de Serviço interna · #${job.identifier}</p>`,
    );
    expect(await report.text()).toContain(
      `<title>Ordem de Serviço #${job.identifier}`,
    );
  } finally {
    test.setTimeout(90000);
    if (job) {
      const latest = await (
        await page.request.get(`/api/appointments/${job.id}/`)
      ).json();
      expect(
        (
          await page.request.post(
            `/api/appointments/${job.id}/permanent-delete/`,
            {
              headers,
              data: { version: latest.version },
            },
          )
        ).status(),
      ).toBe(204);
    }
    const current = await (
      await page.request.get(`/api/clients/${client.id}/`)
    ).json();
    expect(
      (
        await page.request.patch(`/api/clients/${client.id}/`, {
          headers,
          data: {
            version: current.version,
            default_service: client.default_service || null,
          },
        })
      ).status(),
    ).toBe(200);
  }
});
