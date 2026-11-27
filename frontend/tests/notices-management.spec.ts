import { test, expect, type Page } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
async function login(
  page: Page,
  user = "androidqaadmin",
  password = "QA-only-admin-439482!",
) {
  await page.route("**/api/dispatch-notices/", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill(user);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Notificações", exact: true }),
  ).toBeVisible();
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.isVisible()) await menu.click();
}
test("destinatário individual, cancelamento e exclusão sem perder recibos", async ({
  page,
}) => {
  await login(page);
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Avisos", exact: true })
    .click();
  await page.getByRole("button", { name: "Novo aviso", exact: true }).click();
  await expect(
    page.getByLabel("Administração habilitada para receber avisos"),
  ).not.toBeChecked();
  const subject = `Direto 106 QA ${Date.now()}`;
  await page.getByLabel("Assunto", { exact: true }).fill(subject);
  await page
    .getByLabel("Mensagem", { exact: true })
    .fill("Somente o destinatário escolhido deve receber.");
  await page.getByLabel("Frota offline QA", { exact: true }).check();
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await page.locator(".message-list-row").filter({ hasText: subject }).click();
  const table = page.locator(".message-detail tbody");
  await expect(table.locator("tr")).toHaveCount(1);
  await expect(table).toContainText("Frota offline QA");
  await expect(table).not.toContainText("Recepção avisos QA");
  page.on("dialog", (dialog) => {
    throw new Error(`Confirmação nativa inesperada: ${dialog.message()}`);
  });
  await page
    .getByRole("button", { name: "Cancelar envio", exact: true })
    .click();
  const cancelDialog = page.getByRole("dialog", {
    name: "Cancelar envio?",
    exact: true,
  });
  await expect(
    cancelDialog.getByRole("button", { name: "Voltar", exact: true }),
  ).toBeFocused();
  await cancelDialog
    .getByRole("button", { name: "Voltar", exact: true })
    .click();
  await expect(cancelDialog).not.toBeVisible();
  await expect(
    page.getByRole("button", { name: "Cancelar envio", exact: true }),
  ).toBeFocused();
  await page
    .getByRole("button", { name: "Cancelar envio", exact: true })
    .click();
  await cancelDialog
    .getByRole("button", { name: "Cancelar envio", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Aviso cancelado");
  await page.getByRole("button", { name: "Apagar aviso", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Apagar aviso?", exact: true })
    .getByRole("button", { name: "Apagar aviso", exact: true })
    .click();
  await expect(
    page.locator(".message-list-row").filter({ hasText: subject }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Novo aviso", exact: true }),
  ).toBeFocused();
  const headers = {
    "X-CSRFToken": (await (await page.request.get("/api/session/")).json())
      .csrf,
  };
  const rows = (await (await page.request.get("/api/team-messages/")).json())
    .results;
  expect(rows.some((r: any) => r.subject === subject)).toBe(false);
});
test("aviso do técnico aparece no rodapé do monitor e fechar em outra sessão remove de todos", async ({
  page,
  browser,
}) => {
  test.setTimeout(60000);
  await login(page);
  // Drain older synthetic QA alerts so this test does not depend on test order.
  const csrf = (await (await page.request.get("/api/session/")).json()).csrf;
  for (let batch = 0; batch < 20; batch++) {
    const pending = await (
      await page.request.get("/api/team-messages/alerts/")
    ).json();
    for (const row of pending.results) {
      const closed = await page.request.post(
        `/api/team-messages/${row.id}/action/`,
        {
          headers: { "X-CSRFToken": csrf },
          data: { action: "close", version: row.version },
        },
      );
      expect(closed.status()).toBe(200);
    }
    if (!pending.has_more) break;
  }
  const otherContext = await browser.newContext({
      baseURL: "http://127.0.0.1:8021",
    }),
    other = await otherContext.newPage(),
    monitor = await page.context().newPage();
  const subject = `Rodapé compartilhado 106 QA ${Date.now()}`;
  try {
    await login(other, "notice106officeqa", "QA-only-notice106-765432!");
    const boot = await (await page.request.get("/api/bootstrap/")).json();
    await monitor.route("**/api/bootstrap/", (route) =>
      route.fulfill({
        json: {
          ...boot,
          directory: boot.directory
            .filter((t: any) => t.is_technician)
            .slice(0, 2),
        },
      }),
    );
    await monitor.route("**/api/dispatch-notices/", (route) =>
      route.fulfill({ json: [] }),
    );
    await monitor.goto("/monitor");
    await expect(monitor.locator(".monitor-top, .monitor-login")).toBeVisible();
    if (await monitor.locator(".monitor-login").isVisible()) {
      await monitor
        .getByLabel("Usuário", { exact: true })
        .fill("androidqaadmin");
      await monitor
        .getByLabel("Senha", { exact: true })
        .fill("QA-only-admin-439482!");
      await monitor
        .getByRole("button", { name: "Entrar", exact: true })
        .click();
    }
    await expect(monitor.locator(".monitor-top")).toBeVisible();
    const auth = await (
      await page.request.post("/api/mobile/login/", {
        data: {
          username: "fleet105offlineqa",
          password: "QA-only-fleet105-934873!",
          api_key: "android-qa-key-only-not-for-production-123456789",
        },
      })
    ).json();
    const sent = await page.request.post("/api/team-messages/", {
      headers: { Authorization: `Bearer ${auth.token}` },
      data: {
        id: crypto.randomUUID(),
        subject,
        body: "Aviso do técnico enviado à equipe autorizada.",
        created_at: new Date().toISOString(),
        recipients: [],
        to_office: true,
      },
    });
    expect(sent.status()).toBe(201);
    for (const target of [page, other, monitor])
      await expect(
        target.locator(".team-alert").filter({ hasText: subject }),
      ).toBeVisible({ timeout: 12000 });
    await expect
      .poll(async () => {
        const data = await (
          await page.request.get(
            `/api/team-messages/?id=${(await sent.json()).id}`,
          )
        ).json();
        const receipt = data.results[0].receipts.find(
          (r: any) => r.name === "Recepção avisos QA",
        );
        return !!receipt?.delivered_at;
      })
      .toBe(true);
    const footer = monitor.locator(".team-message-alerts.at-monitor");
    const bounds = await footer.boundingBox();
    const viewport = monitor.viewportSize()!;
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height);
    for (const theme of ["light", "dark"]) {
      await page.evaluate(
        (t) => (document.documentElement.dataset.theme = t),
        theme,
      );
      await page.screenshot({
        path: `../.runtime/notices-1.10.6/office-${theme}.png`,
        fullPage: false,
      });
    }
    await monitor.screenshot({
      path: "../.runtime/notices-1.10.6/monitor-footer.png",
      fullPage: true,
    });
    await other
      .locator(".team-alert")
      .filter({ hasText: subject })
      .getByRole("button", { name: "Fechar", exact: true })
      .click();
    for (const target of [page, other, monitor])
      await expect(
        target.locator(".team-alert").filter({ hasText: subject }),
      ).toHaveCount(0, { timeout: 12000 });
  } finally {
    await monitor.close();
    await otherContext.close();
  }
});

test("detalhe aberto pelo sino acompanha cancelamento e exclusão em outra sessão", async ({
  page,
}) => {
  await login(page);
  const csrf = (await (await page.request.get("/api/session/")).json()).csrf;
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const headers = { "X-CSRFToken": csrf };
  const response = await page.request.post("/api/team-messages/", {
    headers,
    data: {
      id: crypto.randomUUID(),
      subject: `Estado externo 106 ${Date.now()}`,
      body: "Atualização externa do aviso aberto.",
      created_at: new Date().toISOString(),
      recipients: [boot.user.id],
      to_office: false,
    },
  });
  expect(response.status()).toBe(201);
  const row = await response.json();
  await page.route("**/api/notifications/", (route) =>
    route.fulfill({
      json: [
        {
          id: 990106,
          kind: "team_message",
          message: "Estado externo QA",
          appointment_id: null,
          context: { message_id: row.id },
          created_at: new Date().toISOString(),
          read: false,
        },
      ],
    }),
  );
  await page.reload();
  await page.getByRole("button", { name: "Notificações", exact: true }).click();
  await page
    .locator(".notification-popover")
    .getByRole("button", { name: /Estado externo QA/ })
    .click();
  await expect(
    page.getByRole("heading", { name: row.subject, exact: true }),
  ).toBeVisible();
  const cancelled = await page.request.post(
    `/api/team-messages/${row.id}/action/`,
    { headers, data: { action: "cancel", version: row.version } },
  );
  expect(cancelled.status()).toBe(200);
  await page.evaluate(() =>
    window.dispatchEvent(new Event("team-messages-changed")),
  );
  await expect(page.getByRole("status")).toContainText("Aviso cancelado");
  const deleted = await page.request.post(
    `/api/team-messages/${row.id}/action/`,
    {
      headers,
      data: { action: "delete", version: (await cancelled.json()).version },
    },
  );
  expect(deleted.status()).toBe(200);
  await page.evaluate(() =>
    window.dispatchEvent(new Event("team-messages-changed")),
  );
  await expect(
    page.getByRole("heading", { name: row.subject, exact: true }),
  ).toHaveCount(0);
});
