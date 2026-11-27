import { test, expect } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
});
test("email tab and optional completion photos remain independent", async ({
  page,
}) => {
  const original = await (await page.request.get("/api/settings/")).json();
  const session = await (await page.request.get("/api/session/")).json();
  try {
    await page
      .getByRole("button", { name: "Configurações", exact: true })
      .click();
    await page.getByRole("button", { name: "E-mails", exact: true }).click();
    await expect(
      page.getByLabel("Enviar ordem de serviço interna automaticamente ao concluir"),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Conta de envio (SMTP)" }),
    ).toBeVisible();
    await page
      .getByLabel("Enviar ordem de serviço interna automaticamente ao concluir")
      .uncheck();
    await page
      .getByLabel("Destinatários internos adicionais (um e-mail por linha)")
      .fill(
        "admin@example.invalid\ncaixa@example.invalid\ngerente@example.invalid",
      );
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect
      .poll(
        async () =>
          (await (await page.request.get("/api/settings/")).json())
            .report_recipients.length,
      )
      .toBe(3);
    await page.screenshot({
      path: "../.runtime/qa/settings-email-170.png",
      fullPage: true,
    });
    await page
      .getByRole("button", { name: "Aplicativo e conclusão", exact: true })
      .click();
    await page.getByLabel(/Exigir fotos/).uncheck();
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect
      .poll(
        async () =>
          (await (await page.request.get("/api/settings/")).json())
            .minimum_photos,
      )
      .toBe(0);
    await expect(page.getByLabel("Quantidade mínima de fotos")).toBeHidden();
    await page.getByLabel(/Exigir fotos/).check();
    await expect(page.getByLabel("Quantidade mínima de fotos")).toHaveValue(
      "1",
    );
    await page.screenshot({
      path: "../.runtime/qa/settings-mobile-170.png",
      fullPage: true,
    });
  } finally {
    await page.request.patch("/api/settings/", {
      headers: { "X-CSRFToken": session.csrf },
      data: {
        report_recipients: original.report_recipients,
        auto_internal_email: original.auto_internal_email,
        minimum_photos: original.minimum_photos,
      },
    });
  }
});
test("client hours allow lunch breaks and expose a colored clock", async ({
  page,
}) => {
  const all = await (await page.request.get("/api/clients/")).json();
  const customer = all.find((c: any) => c.code === "QA-ANDROID");
  const session = await (await page.request.get("/api/session/")).json();
  try {
    await page
      .getByRole("button", { name: "Clientes e contratos", exact: true })
      .click();
    await page
      .getByRole("button", { name: `Abrir ${customer.data.name}`, exact: true })
      .click();
    const panel = page.getByRole("dialog");
    await panel
      .getByLabel("Mostrar horário de funcionamento deste cliente")
      .check();
    const monday = panel.locator(".business-hours-group").first();
    await monday.getByRole("button", { name: "Adicionar período" }).click();
    await panel
      .getByLabel("Horário 1 período 1 fecha", { exact: true })
      .fill("12:00");
    await monday.getByRole("button", { name: "Adicionar período" }).click();
    await panel
      .getByLabel("Horário 1 período 2 abre", { exact: true })
      .fill("13:30");
    await panel.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(panel).toHaveCount(0);
    const row = page.locator("tr").filter({
      has: page.getByRole("button", {
        name: `Abrir ${customer.data.name}`,
        exact: true,
      }),
    });
    await row.locator(".business-hours-trigger").click();
    await expect(row.getByText("08:00 – 12:00").first()).toBeVisible();
    await expect(row.getByText("13:30 – 18:00").first()).toBeVisible();
    await page.screenshot({
      path: "../.runtime/qa/client-hours-170.png",
      fullPage: true,
    });
  } finally {
    const latest = await (
      await page.request.get(`/api/clients/${customer.id}/`)
    ).json();
    await page.request.patch(`/api/clients/${customer.id}/`, {
      headers: { "X-CSRFToken": session.csrf },
      data: {
        version: latest.version,
        business_hours_enabled: customer.business_hours_enabled,
        business_hours: customer.business_hours,
      },
    });
  }
});

test("GPS history filters and downloadable map links", async ({ page }) => {
  await page
    .getByRole("button", { name: "Equipe em campo", exact: true })
    .click();
  const card = page
    .locator(".team-person")
    .filter({
      has: page.getByRole("heading", { name: "Android QA", exact: true }),
    });
  await card
    .getByRole("button", { name: "Histórico de localização", exact: true })
    .click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByText(/Últimas 72 horas/)).toBeVisible();
  await expect(
    panel.getByRole("link", { name: "Abrir mapa" }).first(),
  ).toHaveAttribute("href", /maps.*query=/);
  await page.screenshot({
    path: "../.runtime/qa/gps-history-170.png",
    fullPage: true,
  });
  const download = page.waitForEvent("download");
  await panel
    .getByRole("link", { name: "Exportar para consulta / impressão" })
    .click();
  expect((await download).suggestedFilename()).toBe(
    "historico-localizacao.html",
  );
});
