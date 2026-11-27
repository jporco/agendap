import {
  test,
  expect,
  request,
  type Page,
  type APIRequestContext,
} from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
test.describe.configure({ mode: "serial" });
const password = "QA-fleet-only-438973!";
test("aviso de frota abre o painel correspondente", async ({ page }) => {
  await page.route("**/api/notifications/", (route) =>
    route.fulfill({
      json: [
        {
          id: 990001,
          kind: "fleet",
          message: "Solicitação de carro QA",
          appointment_id: null,
          context: {},
          read: false,
          created_at: "2026-10-20T10:00:00-03:00",
        },
      ],
    }),
  );
  await login(page);
  await page
    .locator(".sidebar")
    .getByRole("button", { name: /^Agenda/ })
    .click();
  await page.getByRole("button", { name: "Notificações", exact: true }).click();
  await page
    .locator(".notification-popover")
    .getByRole("button", { name: /Solicitação de carro QA/ })
    .click();
  await expect(
    page.getByRole("heading", { name: "Frota", exact: true }),
  ).toBeVisible();
});
async function login(
  page: Page,
  user = "androidqaadmin",
  secret = "QA-only-admin-439482!",
) {
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill(user);
  await page.getByLabel("Senha", { exact: true }).fill(secret);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Agendar", exact: true }),
  ).toBeVisible();
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  await page
    .locator(".sidebar")
    .getByRole("button", { name: /^Frota/ })
    .click();
  await expect(
    page.getByRole("heading", { name: "Frota", exact: true }),
  ).toBeVisible();
}
async function auth(user = "androidqaadmin", secret = "QA-only-admin-439482!") {
  const api = await request.newContext({ baseURL: "http://127.0.0.1:8021" });
  const csrf = (await (await api.get("/api/session/")).json()).csrf;
  const response = await api.post("/api/login/", {
    headers: { "X-CSRFToken": csrf },
    data: { username: user, password: secret },
  });
  expect(response.status(), await response.text()).toBe(200);
  return {
    api,
    headers: {
      "X-CSRFToken": (await (await api.get("/api/session/")).json()).csrf,
    },
  };
}
async function setup() {
  const { api, headers } = await auth();
  const prior = (await (await api.get("/api/settings/")).json()).fleet_enabled;
  expect(
    (
      await api.post("/api/fleet/settings/", {
        headers,
        data: { enabled: true },
      })
    ).status(),
  ).toBe(200);
  const token = Date.now();
  const r = await api.post("/api/users/", {
    headers,
    data: {
      username: `fleetqa-${token}`,
      password,
      first_name: `Frota Técnico QA ${token}`,
      is_technician: true,
      role: "technician",
    },
  });
  expect(r.status(), await r.text()).toBe(201);
  const user = await r.json();
  const created = await api.post("/api/fleet/vehicles/", {
    headers,
    data: {
      name: `Veículo Frota QA ${token}`,
      plate: `Q${String(token).slice(-7)}`,
      odometer: 1000,
      notes: "Veículo sintético de teste local",
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  return { api, headers, prior, user, carId: (await created.json()).id };
}
async function cleanup(data: any) {
  const { api, headers, carId, user, prior } = data;
  const tech = await auth(user.username, password);
  const snapshot = await (await tech.api.get("/api/fleet/")).json();
  const car = snapshot.vehicles.find((v: any) => v.id === carId);
  if (car?.holder?.user === user.id) {
    const result = await tech.api.post("/api/fleet/operate/", {
      headers: tech.headers,
      data: {
        vehicle: carId,
        version: car.version,
        request_id: crypto.randomUUID(),
        action: "return",
        odometer: car.odometer,
        fuel: "half",
        notes: "Encerramento do teste QA",
      },
    });
    expect(result.status(), await result.text()).toBe(201);
  }
  await tech.api.dispose();
  const current = (await (await api.get("/api/fleet/")).json()).vehicles.find(
    (v: any) => v.id === carId,
  );
  expect(
    (
      await api.patch(`/api/fleet/vehicles/${carId}/`, {
        headers,
        data: { version: current.version, active: false },
      })
    ).status(),
  ).toBe(200);
  expect(
    (await api.delete(`/api/users/${user.id}/`, { headers })).status(),
  ).toBe(204);
  expect(
    (
      await api.post("/api/fleet/settings/", {
        headers,
        data: { enabled: prior },
      })
    ).status(),
  ).toBe(200);
  await api.dispose();
}

test("retirada com fotos, posse entre atendimentos, histórico e nova retirada sem repetir checklist", async ({
  page,
}) => {
  test.setTimeout(90000);
  const data = await setup();
  try {
    await login(page, data.user.username, password);
    await expect(
      page.getByRole("button", { name: "Novo veículo", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Manutenções", exact: true }),
    ).toHaveCount(0);
    const card = page.locator(".fleet-vehicle").filter({
      has: page.getByRole("heading", {
        name: `Veículo Frota QA ${data.user.username.split("-").pop()}`,
        exact: true,
      }),
    });
    await card
      .getByRole("button", { name: "Retirar veículo", exact: true })
      .click();
    let panel = page.getByRole("dialog");
    const optional = panel.getByRole("checkbox", {
      name: "Registrar também um novo checklist e fotos",
      exact: true,
    });
    if (await optional.isVisible()) await optional.check();
    await panel
      .getByRole("button", { name: "Tudo normal", exact: true })
      .click();
    await expect(panel.locator(".fuel-tank")).toHaveCount(5);
    const full = panel.getByRole("radio", { name: "Cheio", exact: true });
    await full.focus();
    await full.press("ArrowRight");
    await expect(
      panel.getByRole("radio", { name: "3/4", exact: true }),
    ).toBeChecked();
    await full.check();
    for (const label of [
      "Frente",
      "Traseira",
      "Lado esquerdo",
      "Lado direito",
      "Painel / hodômetro",
    ])
      await panel.getByLabel(`Foto ${label}`, { exact: true }).setInputFiles({
        name: "fleet-qa.png",
        mimeType: "image/png",
        buffer: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAgElEQVR4nNXOQREAIAzAsFJnuEITKhGxB9coyNrnUiZxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEufvwNQDKnIB48Be9xcAAAAASUVORK5CYII=",
          "base64",
        ),
      });
    await panel.screenshot({
      path: test.info().outputPath("fleet-inspection-light.png"),
    });
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/fleet/operate/") &&
        r.request().method() === "POST",
    );
    await panel
      .getByRole("button", { name: "Retirar veículo", exact: true })
      .click();
    expect((await response).status()).toBe(201);
    await expect(page.getByText(/Com você:/)).toBeVisible();
    await page
      .getByRole("button", { name: "Meu histórico", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Inspeções e fotos", exact: true })
      .first()
      .click();
    panel = page.getByRole("dialog");
    await expect(panel.getByRole("img")).toHaveCount(5);
    await panel
      .getByRole("button", { name: "Fechar painel", exact: true })
      .click();
    await page.getByRole("button", { name: "Veículos", exact: true }).click();
    await card
      .getByRole("button", { name: "Devolver veículo", exact: true })
      .click();
    panel = page.getByRole("dialog");
    await expect(
      panel.getByRole("button", { name: "Tudo normal", exact: true }),
    ).toHaveCount(0);
    await panel.getByLabel("Quilometragem", { exact: true }).fill("1010");
    await panel.getByRole("radio", { name: "1/2", exact: true }).check();
    await panel
      .getByRole("button", { name: "Devolver veículo", exact: true })
      .click();
    await expect(
      card.getByRole("button", { name: "Retirar veículo", exact: true }),
    ).toBeVisible();
    await card
      .getByRole("button", { name: "Retirar veículo", exact: true })
      .click();
    panel = page.getByRole("dialog");
    await expect(
      panel.getByRole("button", { name: "Tudo normal", exact: true }),
    ).toHaveCount(0);
    await panel.getByRole("radio", { name: "1/2", exact: true }).check();
    await panel
      .getByRole("button", { name: "Retirar veículo", exact: true })
      .click();
    await expect(
      card.getByRole("button", { name: "Devolver veículo", exact: true }),
    ).toBeVisible();
    await page.evaluate(
      () => (document.documentElement.dataset.theme = "dark"),
    );
    await page.screenshot({
      path: test.info().outputPath("fleet-overview-dark.png"),
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      .toBe(true);
    await page.screenshot({
      path: test.info().outputPath("fleet-mobile-dark.png"),
      fullPage: true,
    });
  } finally {
    await cleanup(data);
  }
});

test("gestão de avarias e manutenção com custos separados e menu no lugar correto", async ({
  page,
}) => {
  test.setTimeout(60000);
  const data = await setup();
  try {
    await login(page);
    const nav = await page.locator(".sidebar nav button").allTextContents();
    expect(nav.findIndex((t) => t.trim() === "Frota")).toBeLessThan(
      nav.findIndex((t) => t.trim() === "Configurações"),
    );
    await expect(
      page
        .locator(".sidebar")
        .getByRole("button", { name: "Serviços", exact: true })
        .locator("svg.lucide-briefcase-business"),
    ).toHaveCount(1);
    await expect(
      page
        .locator(".sidebar")
        .getByRole("button", { name: /^Frota/ })
        .locator("svg.lucide-car"),
    ).toHaveCount(1);
    await page
      .getByRole("button", { name: "Avarias e alertas", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Relatar avaria", exact: true })
      .click();
    await page
      .getByRole("combobox", { name: "Veículo", exact: true })
      .last()
      .selectOption(String(data.carId));
    await page
      .getByLabel("Descrição da avaria", { exact: true })
      .fill(`Lâmpada dianteira precisa ser substituída QA ${data.carId}`);
    await page
      .getByRole("button", { name: "Registrar avaria", exact: true })
      .click();
    const record = page.locator(".fleet-records article").filter({
      hasText: `Lâmpada dianteira precisa ser substituída QA ${data.carId}`,
    });
    await record
      .getByRole("button", { name: "Resolver avaria", exact: true })
      .click();
    await record
      .getByLabel("Resolução da avaria", { exact: true })
      .fill("Lâmpada substituída e testada QA");
    await record
      .getByRole("button", { name: "Marcar resolvida", exact: true })
      .click();
    await expect(record.getByText("Resolvida", { exact: true })).toBeVisible();
    await page
      .getByRole("button", { name: "Manutenções", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Registrar manutenção", exact: true })
      .click();
    await page
      .getByRole("combobox", { name: "Veículo", exact: true })
      .last()
      .selectOption(String(data.carId));
    await page.getByLabel("Quilometragem", { exact: true }).fill("1000");
    await page.getByLabel("Custo (R$)", { exact: true }).fill("150");
    await page
      .getByLabel("Serviço realizado", { exact: true })
      .fill(`Troca preventiva de óleo e filtro QA ${data.carId}`);
    await page
      .getByRole("button", { name: "Salvar manutenção", exact: true })
      .click();
    await expect(
      page.getByText(`Troca preventiva de óleo e filtro QA ${data.carId}`, {
        exact: true,
      }),
    ).toBeVisible();
    await data.api.patch(`/api/users/${data.user.id}/`, {
      headers: data.headers,
      data: {
        version: data.user.version,
        permission_overrides: { fleet_maintenance: true, fleet_costs: false },
      },
    });
    await page.context().clearCookies();
    await login(page, data.user.username, password);
    await page
      .getByRole("button", { name: "Manutenções", exact: true })
      .click();
    await expect(
      page.getByRole("columnheader", { name: "Custo", exact: true }),
    ).toHaveCount(0);
    const history = await (
      await page.request.get("/api/fleet/maintenance/")
    ).json();
    expect(history.results.every((r: any) => !("cost" in r))).toBe(true);
  } finally {
    await cleanup(data);
  }
});
