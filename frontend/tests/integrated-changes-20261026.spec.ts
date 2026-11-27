import { test, expect, type Page } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJ1sAAAAASUVORK5CYII=",
  "base64",
);
async function login(page: Page) {
  await page.route("**/api/dispatch-notices/", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/team-messages/alerts/", (r) =>
    r.fulfill({ json: { results: [], has_more: false } }),
  );
  await page.goto("/?date=2030-05-20");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Notificações", exact: true }),
  ).toBeVisible();
}
async function menu(page: Page, name: string) {
  const button = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await button.isVisible()) await button.click();
  await page
    .locator(".sidebar")
    .getByRole("button", { name, exact: true })
    .click();
}

test("perfis editáveis, técnico padrão, ajuste individual e foto privada ampliada", async ({
  page,
}) => {
  test.setTimeout(60000);
  await login(page);
  await menu(page, "Usuários e permissões");
  await page
    .getByRole("tab", { name: "Perfis de permissões", exact: true })
    .click();
  const label = `Perfil QA ${Date.now()}`;
  await page.getByRole("button", { name: "Novo perfil", exact: true }).click();
  let dialog = page.getByRole("dialog", {
    name: "Novo perfil de permissões",
    exact: true,
  });
  await dialog
    .getByRole("textbox", { name: "Nome do perfil", exact: true })
    .fill(label);
  await dialog
    .getByRole("checkbox", {
      name: "Permitir mais de um deslocamento em andamento",
      exact: true,
    })
    .uncheck();
  await dialog
    .getByRole("button", { name: "Salvar perfil", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  const profiles = await (
    await page.request.get("/api/permission-profiles/")
  ).json();
  const profile = profiles.find((p: any) => p.name === label);
  await page
    .getByRole("tab", { name: "Usuários e permissões", exact: true })
    .click();
  await page.getByRole("button", { name: "Novo usuário", exact: true }).click();
  dialog = page.getByRole("dialog", { name: "Novo usuário", exact: true });
  await expect(
    dialog.getByRole("switch", {
      name: "Importar fotos da galeria do celular (antes/depois)",
      exact: true,
    }),
  ).toBeChecked();
  await expect(
    dialog.getByRole("switch", { name: /^Consultar clientes pelo aplicativo/ }),
  ).toBeChecked();
  await expect(
    dialog.getByRole("switch", {
      name: "Aplicar desconto no serviço (sem alterar tarifa)",
      exact: true,
    }),
  ).not.toBeChecked();
  await dialog
    .getByRole("combobox", { name: "Perfil de permissões", exact: true })
    .selectOption(String(profile.id));
  await expect(
    dialog.getByRole("switch", {
      name: "Permitir mais de um deslocamento em andamento",
      exact: true,
    }),
  ).not.toBeChecked();
  await dialog
    .getByRole("switch", {
      name: "Permitir mais de um atendimento iniciado ao mesmo tempo",
      exact: true,
    })
    .uncheck();
  const username = `photoqa${Date.now()}`;
  await dialog
    .getByRole("textbox", { name: "Nome", exact: true })
    .fill(username);
  await dialog
    .getByRole("textbox", { name: "Usuário de acesso", exact: true })
    .fill(username);
  await dialog
    .getByLabel("Senha", { exact: true })
    .fill("QA-only-avatar-398472!");
  await dialog
    .locator('input[type="file"]')
    .setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: png });
  await expect(dialog.locator(".avatar img")).toHaveAttribute(
    "src",
    /^data:image/,
  );
  const saved = page.waitForResponse(
    (r) => r.url().endsWith("/api/users/") && r.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
  const user = await (await saved).json();
  await expect(dialog).toHaveCount(0);
  expect(user.capabilities.multiple_traveling).toBe(false);
  expect(user.capabilities.multiple_working).toBe(false);
  const avatar = page
    .locator(".cell-person")
    .filter({ hasText: username })
    .locator(".avatar");
  await expect(avatar.locator("img")).toHaveAttribute("src", /size=thumb/);
  await avatar.hover();
  const preview = page.getByRole("tooltip").filter({ hasText: username });
  await expect(preview).toBeVisible();
  await expect
    .poll(() =>
      preview.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth),
    )
    .toBeGreaterThan(0);
  const bounds = await preview.boundingBox();
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await page.screenshot({
    path: "../.runtime/web-apk-20261026/avatar-preview.png",
  });
  await page.keyboard.press("Escape");
  await page
    .getByRole("tab", { name: "Perfis de permissões", exact: true })
    .click();
  await page
    .getByRole("button", { name: `Remover perfil ${label}`, exact: true })
    .click();
  const confirm = page.getByRole("dialog", {
    name: "Remover perfil de permissões?",
    exact: true,
  });
  await expect(
    confirm.getByRole("button", { name: "Voltar", exact: true }),
  ).toBeFocused();
  await confirm
    .getByRole("button", { name: "Remover perfil", exact: true })
    .click();
  const unchanged = await (
    await page.request.get(`/api/users/${user.id}/`)
  ).json();
  expect(unchanged.permission_overrides).toEqual(user.permission_overrides);
});

test("foto acima de 1 MB é recusada sem perder o formulário", async ({
  page,
}) => {
  await login(page);
  await menu(page, "Usuários e permissões");
  await page.getByRole("button", { name: "Novo usuário", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "Novo usuário",
    exact: true,
  });
  await dialog
    .getByRole("textbox", { name: "Nome", exact: true })
    .fill("Rascunho preservado");
  await dialog
    .locator('input[type="file"]')
    .setInputFiles({
      name: "grande.png",
      mimeType: "image/png",
      buffer: Buffer.alloc(1024 * 1024 + 1),
    });
  await expect(
    dialog.getByText("A foto deve ter no máximo 1 MB.", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("textbox", { name: "Nome", exact: true }),
  ).toHaveValue("Rascunho preservado");
});

for (const theme of ["light", "dark"])
  for (const width of [1440, 390])
    test(`alerta da frota mantém padrão com margens, checklist e fotos · ${theme} · ${width}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 950 });
      await page.addInitScript(
        (theme) => localStorage.setItem("agenda-theme", theme),
        theme,
      );
      await page.route("**/qa-alert-photo.png", (r) =>
        r.fulfill({ body: png, contentType: "image/png" }),
      );
      await page.route("**/api/fleet/problem-alerts/**", (r) => {
        const sample = {
          id: 910026,
          vehicle: 4,
          vehicle_name: "Montana",
          plate: "QXY5A52",
          actor: "Diogo Meinardo",
          occurred_at: "2026-10-26T13:19:00Z",
          problems: ["Vidros"],
        };
        if (r.request().method() === "POST")
          return r.fulfill({ json: { seen: true } });
        if (r.request().url().includes("/910026/"))
          return r.fulfill({
            json: {
              ...sample,
              inspection: {
                id: 5,
                kind: "pickup",
                odometer: 85152,
                fuel: "half",
                answers: { oil: true, glass: false },
                items: { oil: "Óleo", glass: "Vidros" },
                notes: "Para-brisa quebrado; ar condicionado com problema.",
                photos: [
                  {
                    id: "front",
                    position: "front",
                    url: "/qa-alert-photo.png",
                  },
                ],
              },
            },
          });
        return r.fulfill({ json: { unread: 1, results: [sample] } });
      });
      await login(page);
      const button = page.getByRole("button", {
        name: "Abrir menu",
        exact: true,
      });
      if (await button.isVisible()) await button.click();
      await page
        .locator(".sidebar")
        .getByRole("button", { name: /^Frota/ })
        .click();
      await page.locator(".fleet-problem-card").first().click();
      const dialog = page.getByRole("dialog", {
        name: "Registro do problema · Montana",
        exact: true,
      });
      await expect(dialog).toBeVisible();
      await expect(dialog.locator(".panel-body")).toHaveCSS(
        "padding-left",
        width <= 700 ? "16px" : "20px",
      );
      await expect(dialog).toContainText("Checklist registrado");
      await expect(dialog).toContainText("Para-brisa quebrado");
      await expect(
        dialog.getByRole("link", { name: /Abrir foto Frente/ }),
      ).toHaveAttribute("target", "_blank");
      expect(
        await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      await dialog.screenshot({
        path: `../.runtime/web-apk-20261026/fleet-alert-${theme}-${width}.png`,
      });
    });

test("última ocorrência abre sem alterar aba, busca ou filtro da avaria", async ({
  page,
}) => {
  await page.route("**/api/fleet/issues/?**", (r) =>
    r.fulfill({
      json: {
        results: [
          {
            id: 910026,
            vehicle: 4,
            vehicle_name: "Montana",
            item: "glass",
            description: "Vidros com problema",
            severity: "medium",
            state: "pending",
            actor: "Diogo",
            created_at: "2026-10-23T10:46:00Z",
            last_reported_at: "2026-10-26T13:19:00Z",
            occurrence_count: 2,
            version: 1,
            source: null,
          },
        ],
        next: null,
      },
    }),
  );
  await page.route("**/api/fleet/issues/910026/occurrences/?**", (r) =>
    r.fulfill({
      json: {
        results: [
          {
            id: 100,
            reported_at: "2026-10-26T13:19:00Z",
            actor: "Diogo",
            item_label: "Vidros",
            notes: "Para-brisa quebrado",
            offline: true,
            has_evidence: true,
          },
        ],
        next: null,
      },
    }),
  );
  await page.route(
    "**/api/fleet/issues/910026/occurrences/100/inspection/",
    (r) =>
      r.fulfill({
        json: {
          vehicle_name: "Montana",
          plate: "QXY5A52",
          user_name: "Diogo",
          source_issue: 910026,
          inspections: [
            {
              id: 5,
              kind: "pickup",
              actor: "Diogo",
              created_at: "2026-10-26T13:19:00Z",
              odometer: 85152,
              fuel: "half",
              answers: {},
              items: {},
              notes: "Para-brisa quebrado",
              photos: [],
            },
          ],
        },
      }),
  );
  await login(page);
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  await page
    .locator(".sidebar")
    .getByRole("button", { name: /^Frota/ })
    .click();
  await page
    .getByRole("button", { name: "Avarias e alertas", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Pesquisar problemas", exact: true })
    .fill("Vidros");
  await page
    .getByRole("combobox", { name: "Situação da avaria", exact: true })
    .selectOption("pending");
  await page
    .getByRole("button", { name: "Ver histórico de relatos", exact: true })
    .click();
  await expect(page.locator(".fleet-occurrence-history")).toContainText(
    "Para-brisa quebrado",
  );
  await page
    .getByRole("button", { name: "Abrir inspeção do relato 100", exact: true })
    .click();
  await expect(page.locator(".fleet-inspection-history")).toContainText(
    "Para-brisa quebrado",
  );
  await page
    .getByRole("button", { name: "Fechar painel", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Avarias e alertas", exact: true }),
  ).toHaveClass(/active/);
  await expect(
    page.getByRole("textbox", { name: "Pesquisar problemas", exact: true }),
  ).toHaveValue("Vidros");
  await expect(
    page.getByRole("combobox", { name: "Situação da avaria", exact: true }),
  ).toHaveValue("pending");
});
