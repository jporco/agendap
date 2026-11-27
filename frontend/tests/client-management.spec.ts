import { test, expect, type Page } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });

async function login(page: Page) {
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Agendar", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
}

test("mínimo de 60 minutos é válido e salva serviço por hora", async ({
  page,
}) => {
  await login(page);
  await page
    .getByRole("button", { name: "Serviços e veículos", exact: true })
    .click();
  await page.getByRole("button", { name: "Novo serviço", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Nome", { exact: true })
    .fill(`Mínimo 60 QA ${Date.now()}`);
  await dialog.getByLabel("Forma de cobrança").selectOption("hourly");
  const minimum = dialog.getByLabel("Tempo mínimo cobrado (min)", {
    exact: false,
  });
  await minimum.fill("60");
  expect(
    await minimum.evaluate((node: HTMLInputElement) => node.checkValidity()),
  ).toBe(true);
  await dialog.getByLabel("Tarifa por hora (R$)").fill("180");
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/services/") && r.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
  const saved = await response;
  expect(saved.status()).toBe(201);
  expect((await saved.json()).minimum_minutes).toBe(60);
  await expect(dialog).not.toBeVisible();
});

const client = {
  group_name: "",
  last_synced_at: null,
  deleted_at: null,
  id: 999981,
  external_id: "999981",
  code: "QA98",
  source_code: "QA98",
  external_types: [],
  contract_types: [],
  local_contract_types: [],
  api_local_contract_types: [],
  contract_source: "api",
  api_contract_types_override: null,
  api_check_enabled: true,
  active: true,
  version: 1,
  data: {
    name: "Cliente conferência QA",
    address: "Rua local, 10",
    phone: "123",
    document: "",
    email: "",
    contact: "",
  },
  source_data: { address: "Rua local, 10" },
  local_data: {},
  differences: {},
  match_status: "equal",
  contracts: [],
};

test("endereço automático verde/vermelho, manter ou atualizar só endereço sem alterar outros campos", async ({
  page,
}) => {
  let equal = false;
  let currentClient = client;
  await page.route("**/api/clients/search/", (route) =>
    route.fulfill({ json: { results: [client], total: 1, page: 1, pages: 1 } }),
  );
  await page.route("**/api/store-clients/preview/", (route) =>
    route.fulfill({
      json: {
        agenda_id: currentClient.id,
        version: currentClient.version,
        store: {
          external_id: client.external_id,
          name: client.data.name,
          address: equal ? currentClient.data.address : "Rua API, 20",
          code: client.code,
        },
        fields: [
          {
            key: "address",
            label: "Endereço",
            agenda: currentClient.data.address,
            store: equal ? currentClient.data.address : "Rua API, 20",
            same: equal,
          },
          {
            key: "phone",
            label: "Telefone",
            agenda: "123",
            store: "456",
            same: false,
          },
        ],
        candidates: [],
        similar: [],
      },
    }),
  );
  let applied: any = null;
  await page.route("**/api/store-clients/apply/", (route) => {
    applied = route.request().postDataJSON();
    currentClient = {
      ...client,
      version: 2,
      data: { ...client.data, address: "Rua API, 20" },
    };
    return route.fulfill({
      json: {
        ...client,
        version: 2,
        data: { ...client.data, address: "Rua API, 20" },
        source_data: { address: "Rua API, 20" },
        differences: { phone: { local: "123", source: "456" } },
      },
    });
  });
  await login(page);
  await page.getByRole("button", { name: "Agendar", exact: true }).click();
  await page
    .getByLabel("Cliente", { exact: true })
    .fill("Cliente conferência QA");
  await page
    .locator(".client-picker-list")
    .getByRole("button", { name: /Cliente conferência QA Cód/ })
    .click();
  const check = page.getByRole("button", {
    name: "Conferir endereço na API",
    exact: true,
  });
  await expect(check).toHaveCount(1);
  await expect(check).toHaveClass(/address-check--different/);
  await check.click();
  const review = page.getByRole("dialog", {
    name: "Conferir endereço",
    exact: true,
  });
  await expect(review).toContainText("Rua local, 10");
  await expect(review).toContainText("Rua API, 20");
  await expect(review.getByLabel("Atualizar Telefone")).toHaveCount(0);
  await review.getByRole("button", { name: "Fechar e manter atual" }).click();
  expect(applied).toBeNull();
  await expect(check).toHaveClass(/address-check--different/);
  equal = true;
  await check.click();
  await review.getByRole("button", { name: "Conferir novamente" }).click();
  await expect(check).toHaveClass(/address-check--equal/);
  await review.getByRole("button", { name: "Fechar e manter atual" }).click();
  equal = false;
  await check.click();
  await review.getByRole("button", { name: "Conferir novamente" }).click();
  await expect(check).toHaveClass(/address-check--different/);
  equal = true;
  await review.getByRole("button", { name: "Puxar endereço da API" }).click();
  expect(applied.fields).toEqual(["address"]);
  await expect(page.locator(".client-summary")).toContainText("Rua API, 20");
  await expect(check).toHaveClass(/address-check--equal/);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await check.click();
    expect(
      await review.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    ).toBe(true);
    await review.getByRole("button", { name: "Fechar e manter atual" }).click();
  }
});

for (const state of ["missing", "ambiguous", "stale"]) {
  test(`address cannot be imported from ${state} comparison`, async ({
    page,
  }) => {
    await page.route("**/api/clients/search/", (route) =>
      route.fulfill({
        json: { results: [client], total: 1, page: 1, pages: 1 },
      }),
    );
    await page.route("**/api/store-clients/preview/", (route) =>
      route.fulfill({
        json: {
          agenda_id: client.id,
          version: state === "stale" ? client.version + 1 : client.version,
          store:
            state === "stale"
              ? { external_id: client.external_id, address: "Rua API" }
              : null,
          fields:
            state === "stale"
              ? [
                  {
                    key: "address",
                    agenda: client.data.address,
                    store: "Rua API",
                    same: true,
                  },
                ]
              : [],
          candidates:
            state === "ambiguous"
              ? [
                  {
                    store: {
                      external_id: "1",
                      name: "Ambíguo",
                      address: "Rua API",
                    },
                    fields: [],
                  },
                ]
              : [],
        },
      }),
    );
    let writes = 0;
    await page.route("**/api/store-clients/apply/", (route) => {
      writes++;
      return route.abort();
    });
    await login(page);
    await page.getByRole("button", { name: "Agendar", exact: true }).click();
    await page
      .getByLabel("Cliente", { exact: true })
      .fill("Cliente conferência QA");
    await page
      .locator(".client-picker-list")
      .getByRole("button", { name: /Cliente conferência QA Cód/ })
      .click();
    const check = page.getByRole("button", {
      name: "Conferir endereço na API",
      exact: true,
    });
    await check.click();
    const modal = page.getByRole("dialog", {
      name: "Conferir endereço",
      exact: true,
    });
    await expect(check).toHaveClass(/address-check--warning/);
    await expect(
      modal.getByRole("button", { name: "Puxar endereço da API" }),
    ).toBeDisabled();
    await modal.getByRole("button", { name: "Fechar e manter atual" }).click();
    expect(writes).toBe(0);
    await expect(page.locator(".client-summary")).toContainText(
      "Rua local, 10",
    );
  });
}

test("Conferir agora mostra diferenças sem salvar e permite escolher campos", async ({
  page,
}) => {
  await page.route("**/api/clients/search/", (route) =>
    route.fulfill({ json: { results: [client], total: 1, page: 1, pages: 1 } }),
  );
  await page.route("**/api/store-clients/preview/", (route) =>
    route.fulfill({
      json: {
        agenda_id: client.id,
        version: client.version,
        store: {
          external_id: client.external_id,
          name: client.data.name,
          code: client.code,
        },
        fields: [
          {
            key: "address",
            label: "Endereço",
            agenda: client.data.address,
            store: "Rua API, 20",
            same: false,
          },
          {
            key: "phone",
            label: "Telefone",
            agenda: "123",
            store: "456",
            same: false,
          },
        ],
        candidates: [],
      },
    }),
  );
  let changes: any = null;
  await page.route("**/api/store-clients/apply/", (route) => {
    changes = route.request().postDataJSON();
    return route.fulfill({ json: { ...client, version: 2 } });
  });
  await login(page);
  await page
    .getByRole("button", { name: "Clientes e contratos", exact: true })
    .click();
  await page
    .getByRole("button", { name: `Abrir ${client.data.name}`, exact: true })
    .click();
  await page
    .getByRole("button", { name: "Conferir agora", exact: true })
    .click();
  const review = page.getByRole("region", { name: "Comparação com a API" });
  await expect(review).toContainText("Agenda: Rua local, 10");
  await expect(review).toContainText("API da loja: Rua API, 20");
  expect(changes).toBeNull();
  await review.getByRole("button", { name: "Manter na agenda" }).click();
  await page
    .getByRole("button", { name: "Conferir agora", exact: true })
    .click();
  await review.getByLabel("Atualizar Telefone").check();
  await review
    .getByRole("button", { name: "Atualizar selecionados", exact: true })
    .click();
  expect(changes.fields).toEqual(["phone"]);
  await expect(page.getByRole("dialog")).not.toBeVisible();
});

test("gerenciamento em lote atravessa páginas e permite excluir/restaurar sem perder seleção", async ({
  page,
}) => {
  await login(page);
  await page
    .getByRole("button", { name: "Clientes e contratos", exact: true })
    .click();
  await page
    .getByPlaceholder("Buscar empresa ou documento…")
    .fill("Lote Navegador QA");
  await expect(
    page.locator(".table-toolbar").getByText("35", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Gerenciar clientes" }).click();
  await page
    .getByRole("button", { name: "Selecionar todos os 35 resultados" })
    .click();
  await page
    .getByLabel("Selecionar Lote Navegador QA 00", { exact: true })
    .uncheck();
  await page.getByRole("button", { name: "Próxima", exact: true }).click();
  await expect(
    page.getByLabel("Selecionar Lote Navegador QA 34", { exact: true }),
  ).toBeChecked();
  await expect(page.locator(".client-bulk-toolbar")).toContainText(
    "34 selecionados",
  );
  await page
    .getByRole("button", { name: "Excluir selecionados", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Excluir 34 cliente(s)?");
  await dialog.getByRole("button", { name: "Confirmar", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.locator(".table-toolbar").getByText("1", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Estado dos clientes").selectOption("deleted");
  await expect(
    page.locator(".table-toolbar").getByText("34", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Selecionar todos os 34 resultados" })
    .click();
  await page
    .getByRole("button", { name: "Restaurar selecionados", exact: true })
    .click();
  await dialog.getByRole("button", { name: "Confirmar", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page.getByLabel("Estado dos clientes").selectOption("inactive");
  await expect(
    page.locator(".table-toolbar").getByText("34", { exact: true }),
  ).toBeVisible();
});
