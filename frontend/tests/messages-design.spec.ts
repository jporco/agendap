import { test, expect, type Page } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:8021" });
const artifacts = "../.runtime/web-messages-20261021";
async function login(page: Page, tech = false) {
  await page.route("**/api/dispatch-notices/", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto("/");
  await page
    .getByLabel("Usuário", { exact: true })
    .fill(tech ? "fleet105offlineqa" : "androidqaadmin");
  await page
    .getByLabel("Senha", { exact: true })
    .fill(tech ? "QA-only-fleet105-934873!" : "QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Notificações", exact: true }),
  ).toBeVisible();
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Avisos", exact: true })
    .click();
  await expect(page.locator(".sidebar .workspace-tag")).toHaveCount(0);
  await expect(page.locator(".sidebar .brand")).toBeVisible();
}
async function fits(page: Page) {
  const measurements = await page.evaluate(() => ({
    width: innerWidth,
    scroll: document.documentElement.scrollWidth,
    outside: [...document.querySelectorAll(".messages-page *")]
      .filter((node) => {
        const head = node.closest("thead");
        if (head && getComputedStyle(head).clipPath !== "none") return false;
        return node.getBoundingClientRect().right > innerWidth + 1;
      })
      .map((node) => ({
        tag: node.tagName,
        cls: node.className,
        right: node.getBoundingClientRect().right,
      }))
      .slice(0, 10),
  }));
  // Global document scrollWidth uses unzoomed units in this app (html zoom .9).
  // Actual element bounds are viewport-relative and expose real clipping.
  expect(measurements.outside, JSON.stringify(measurements)).toEqual([]);
}
async function equalHeights(page: Page, selector: string) {
  const heights = await page
    .locator(selector)
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().height),
    );
  expect(heights.length).toBeGreaterThan(1);
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(1);
  const widths = await page
    .locator(selector)
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().width),
    );
  expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(1);
  // The existing application uses body zoom: .9; verify the CSS size separately.
  const minSizes = await page
    .locator(selector)
    .evaluateAll((nodes) =>
      nodes.map((node) => parseFloat(getComputedStyle(node).minHeight)),
    );
  expect(Math.min(...minSizes)).toBeGreaterThanOrEqual(40);
}
test("layout simétrico, temas, confirmação interna acessível e erro de versão", async ({
  page,
}) => {
  test.setTimeout(90000);
  const nativeDialogs: string[] = [];
  page.on("dialog", async (dialog) => {
    nativeDialogs.push(dialog.type());
    await dialog.dismiss();
  });
  await login(page);
  await page.getByRole("button", { name: "Novo aviso", exact: true }).click();
  await page
    .getByLabel("Assunto", { exact: true })
    .fill(`Checklist da equipe — alinhamento QA ${Date.now()}`);
  await page
    .getByLabel("Mensagem", { exact: true })
    .fill(
      "André, confira o equipamento antes da saída.\n\nSe houver qualquer problema, responda a este aviso com os detalhes para a equipe.",
    );
  await page.getByLabel("Frota offline QA", { exact: true }).check();
  const subject = await page
    .getByLabel("Assunto", { exact: true })
    .inputValue();
  for (const theme of ["dark", "light"]) {
    await page.evaluate(
      (value) => (document.documentElement.dataset.theme = value),
      theme,
    );
    for (const width of [1440, 760, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      if (width < 540) {
        const closeMenu = page.getByRole("button", {
          name: "Ocultar menu",
          exact: true,
        });
        if (await closeMenu.isVisible()) await closeMenu.click();
        await expect(page.locator(".sidebar")).not.toHaveClass(/open/);
      }
      await fits(page);
      await equalHeights(page, ".message-form-footer .button");
      const boxes = await page
        .locator(".message-targets label")
        .evaluateAll((nodes) =>
          nodes.map((node) => node.getBoundingClientRect().width),
        );
      expect(Math.max(...boxes) - Math.min(...boxes)).toBeLessThan(1);
      await page.screenshot({
        path: `${artifacts}/compose-${theme}-${width}.png`,
        fullPage: true,
      });
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect(
    page.locator(".message-list-row").filter({ hasText: subject }),
  ).toBeVisible();
  await page.screenshot({
    path: `${artifacts}/list-light.png`,
    fullPage: true,
  });
  await page.locator(".message-list-row").filter({ hasText: subject }).click();
  await expect(page.locator(".message-envelope")).toContainText(
    "Frota offline QA",
  );
  for (const theme of ["dark", "light"]) {
    await page.evaluate(
      (value) => (document.documentElement.dataset.theme = value),
      theme,
    );
    for (const width of [1440, 760, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await fits(page);
      await equalHeights(page, ".message-detail-actions .button");
      await page.screenshot({
        path: `${artifacts}/detail-${theme}-${width}.png`,
        fullPage: true,
      });
    }
  }
  const opener = page.getByRole("button", {
    name: "Cancelar envio",
    exact: true,
  });
  await opener.click();
  const dialog = page.getByRole("dialog", {
    name: "Cancelar envio?",
    exact: true,
  });
  await expect(
    dialog.getByRole("button", { name: "Voltar", exact: true }),
  ).toBeFocused();
  await expect(dialog).toContainText(subject);
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press("Tab");
    expect(
      await dialog.evaluate((node) => node.contains(document.activeElement)),
    ).toBe(true);
  }
  await page.screenshot({
    path: `${artifacts}/confirmation-mobile.png`,
    fullPage: true,
  });
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(opener).toBeFocused();
  await opener.click();
  await page.route(
    "**/api/team-messages/*/action/",
    async (route) => {
      await route.fulfill({
        status: 409,
        json: {
          detail: "Este aviso foi alterado. Atualize antes de continuar.",
        },
      });
    },
    { times: 1 },
  );
  await dialog
    .getByRole("button", { name: "Cancelar envio", exact: true })
    .click();
  await expect(dialog).toContainText("Este aviso foi alterado");
  await expect(
    dialog.getByRole("button", { name: "Voltar", exact: true }),
  ).toBeEnabled();
  await dialog.getByRole("button", { name: "Voltar", exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await opener.click();
  await page.screenshot({
    path: `${artifacts}/confirmation-desktop.png`,
    fullPage: true,
  });
  await dialog
    .getByRole("button", { name: "Cancelar envio", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("status")).toContainText("Aviso cancelado");
  expect(nativeDialogs).toEqual([]);
});

test("técnico responde sem opções administrativas e sem perder o contexto", async ({
  page,
}) => {
  await login(page);
  const csrf = (await (await page.request.get("/api/session/")).json()).csrf;
  const contacts = await (
    await page.request.get("/api/team-messages/contacts/")
  ).json();
  const recipient = contacts.find(
    (row: { name: string }) => row.name === "Frota offline QA",
  );
  const subject = `Consulta técnica QA ${Date.now()}`;
  const sent = await page.request.post("/api/team-messages/", {
    headers: { "X-CSRFToken": csrf },
    data: {
      id: crypto.randomUUID(),
      subject,
      body: "Pode confirmar a previsão de retorno?",
      recipients: [recipient.id],
      to_office: false,
      kind: "request",
      created_at: new Date().toISOString(),
    },
  });
  expect(sent.status()).toBe(201);
  await page.request.post("/api/logout/", { headers: { "X-CSRFToken": csrf } });
  await login(page, true);
  await page.locator(".message-list-row").filter({ hasText: subject }).click();
  await expect(
    page.getByRole("button", { name: "Cancelar envio", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Apagar aviso", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Responder", exact: true }).click();
  await expect(page.locator(".message-reply-context")).toContainText(subject);
  await expect(page.locator(".message-targets")).toHaveCount(0);
  await page
    .getByLabel("Mensagem", { exact: true })
    .fill("Retorno previsto para 17h. Equipamento conferido.");
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect(page.locator(".message-compose")).toHaveCount(0);
  await page.getByRole("button", { name: "Voltar", exact: true }).click();
  await expect(
    page.locator(".message-list-row").filter({ hasText: `Re: ${subject}` }),
  ).toBeVisible();
});
