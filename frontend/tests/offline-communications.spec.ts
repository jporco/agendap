import { test, expect } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
async function login(page: any) {
  await page.route("**/api/dispatch-notices/", (route: any) =>
    route.fulfill({ json: [] }),
  );
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Agendar", exact: true }),
  ).toBeVisible();
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.isVisible()) await menu.click();
}
test("checklist editável preserva os itens e não deixa conteúdo fora da tela", async ({
  page,
}) => {
  const addedLabel=`Verificação adicional QA ${Date.now()}`;
  await login(page);
  const headers = {
    "X-CSRFToken": (await (await page.request.get("/api/session/")).json())
      .csrf,
  };
  const prior = await (await page.request.get("/api/fleet/checklist/")).json();
  try {
    await page.getByRole("button", { name: "Frota", exact: true }).click();
    await page.getByRole("button", { name: "Checklist", exact: true }).click();
    const first = page.getByLabel("Nome do item 1", { exact: true });
    await first.fill("Óleo do motor QA");
    await page
      .getByRole("button", { name: "Adicionar item", exact: true })
      .click();
    await page
      .getByLabel(`Nome do item ${prior.items.length + 1}`, { exact: true })
      .fill(addedLabel);
    await page
      .getByRole("button", { name: "Salvar checklist", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText("Checklist salvo");
    const saved = await (
      await page.request.get("/api/fleet/checklist/")
    ).json();
    expect(saved.items).toHaveLength(prior.items.length + 1);
    expect(saved.items[0].label).toBe("Óleo do motor QA");
    for (const width of [1440, 760]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: `../.runtime/sync-reliability-1.10.5/checklist-${width}.png`,
        fullPage: true,
      });
    }
    page.once("dialog", (dialog) => dialog.accept());
    await page
      .getByRole("button", {
        name: `Remover ${addedLabel}`,
        exact: true,
      })
      .click();
    await page
      .getByRole("button", { name: "Salvar checklist", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText("Checklist salvo");
    await page
      .getByRole("button", { name: "Registros do celular", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Registros do celular", exact: true }),
    ).toBeVisible();
    const records=await(await page.request.get('/api/fleet/offline/')).json();
    await expect(page.getByRole('region',{name:'Registros da frota no celular'}).locator('tbody tr')).toHaveCount(records.results.length);
    await expect(page.getByText("Evidências em envio")).toHaveCount(0);
  } finally {
    const current = await (
      await page.request.get("/api/fleet/checklist/")
    ).json();
    expect(
      (
        await page.request.post("/api/fleet/checklist/", {
          headers,
          data: { revision: current.revision, items: prior.items },
        })
      ).status(),
    ).toBe(200);
  }
});
test("central envia aviso ao celular e abre a mensagem pelo sino", async ({
  page,
}) => {
  const subject = `Aviso integração APK QA ${Date.now()}`;
  await login(page);
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Avisos", exact: true })
    .click();
  await page.getByRole("button", { name: "Novo aviso", exact: true }).click();
  await page.getByLabel("Assunto", { exact: true }).fill(subject);
  await page
    .getByLabel("Mensagem", { exact: true })
    .fill(
      "Confirmar recebimento no celular, separado de visualização no navegador.",
    );
  await page
    .getByLabel("Administração habilitada para receber avisos")
    .uncheck();
  await page.getByLabel("Frota offline QA", { exact: true }).check();
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  const row = page.locator(".message-list-row").filter({ hasText: subject });
  await expect(row).toBeVisible();
  await row.click();
  await expect(page.getByText("Aguardando confirmação do APK")).toBeVisible();
  const data = await (await page.request.get("/api/team-messages/")).json();
  const message = data.results.find((r: any) => r.subject === subject);
  expect(message).toBeTruthy();
  await page.screenshot({
    path: "../.runtime/sync-reliability-1.10.5/messages-receipts.png",
    fullPage: true,
  });
  await page.route("**/api/notifications/", (route) =>
    route.fulfill({
      json: [
        {
          id: 990105,
          kind: "team_message",
          message: "Mensagem de teste da central",
          appointment_id: null,
          context: { message_id: message.id },
          created_at: new Date().toISOString(),
          read: false,
        },
      ],
    }),
  );
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Notificações", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Notificações", exact: true }).click();
  await page
    .locator(".notification-popover")
    .getByRole("button", { name: /Mensagem de teste da central/ })
    .click();
  await expect(
    page.getByRole("heading", { name: subject, exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
