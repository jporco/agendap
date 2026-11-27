import { test, expect, type Page } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });

test("appointment history shows recorded duration changes including legacy audit details inline",async({page})=>{
  const headers=await login(page);
  const clients=await(await page.request.get("/api/clients/")).json();
  const services=await(await page.request.get("/api/services/")).json();
  const users=await(await page.request.get("/api/users/")).json();
  const tech=users.find((u:any)=>u.username==="tags-layout-qa"),customer=clients.find((c:any)=>c.code==="TAG-LOCAL-20261019"),service=services.find((s:any)=>s.name.startsWith("ATENDIMENTO QA PRESTAÇÃO"));
  let job:any;
  try {
    const created=await page.request.post("/api/appointments/",{headers,data:{technician:tech.id,client:customer.id,service:service.id,starts_at:"2040-01-10T08:00:00-03:00",ends_at:"2040-01-10T09:00:00-03:00",price:"90",description:"Validar histórico detalhado de duração QA"}});
    expect(created.status(),await created.text()).toBe(201);job=await created.json();
    const changed=await page.request.patch(`/api/appointments/${job.id}/`,{headers,data:{version:job.version,starts_at:job.starts_at,ends_at:"2040-01-10T12:00:00-03:00"}});
    expect(changed.status(),await changed.text()).toBe(200);job=await changed.json();
    await page.route(`**/api/appointments/${job.id}/history/`,async route=>{const response=await route.fetch();const data=await response.json();for(const row of data){if(row.details.before)delete row.details.before.expected_minutes;if(row.details.after)delete row.details.after.expected_minutes;}await route.fulfill({json:data});});
    await page.getByRole("button",{name:"Atualizar agenda",exact:true}).click();
    await page.getByRole("button",{name:`Abrir atendimento #${job.identifier}: ${job.client_name}`,exact:true}).click();
    const dialog=page.getByRole("dialog");await dialog.getByRole("button",{name:"Histórico",exact:true}).click();
    await expect(dialog.getByText(/Duração prevista: 1 h → 4 h/)).toBeVisible();
    await dialog.getByText("Ver alterações detalhadas registradas",{exact:true}).click();
    const trail=dialog.locator(".appointment-audit-trail");await expect(trail).toContainText("Duração prevista");await expect(trail).toContainText("1 h → 4 h");
    await dialog.screenshot({path:"/tmp/agenda-client-tags-20261019-4A580m/history-details.png"});
  }finally{if(job){const latest=await(await page.request.get(`/api/appointments/${job.id}/`)).json();const removed=await page.request.post(`/api/appointments/${job.id}/permanent-delete/`,{headers,data:{version:latest.version,reason:"Limpeza de fixture isolada do histórico QA"}});expect(removed.status()).toBe(204);}}
});

test("disabled API address check stays local and booking fits narrower screens in both themes", async ({
  page,
}) => {
  await login(page);
  const clients = await (await page.request.get("/api/clients/")).json();
  const original = clients.find((c: any) => c.code === "TAG-BOUND-20261019");
  const local = {
    ...original,
    id: 999989,
    external_id: null,
    api_reference_id: original.external_id,
    api_check_enabled: false,
    match_status: "disabled",
    data: { ...original.data, name: "Unidade sem conferência QA" },
    differences: {},
  };
  await page.route("**/api/clients/search/", (route) =>
    route.fulfill({ json: { results: [local], total: 1, pages: 1, page: 1 } }),
  );
  let checks = 0;
  await page.route("**/api/store-clients/preview/", (route) => {
    checks++;
    return route.fulfill({
      status: 400,
      json: { detail: "Não deveria consultar" },
    });
  });
  await page.setViewportSize({ width: 960, height: 800 });
  await page.getByRole("button", { name: "Agendar", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("textbox", { name: "Cliente", exact: true })
    .fill(local.data.name);
  await dialog
    .locator(".client-picker-list button")
    .filter({ hasText: local.data.name })
    .click();
  await expect(
    dialog.getByRole("button", {
      name: "Conferir endereço na API",
      exact: true,
    }),
  ).toBeDisabled();
  await expect(
    dialog.getByRole("button", {
      name: "Conferir endereço na API",
      exact: true,
    }),
  ).toHaveAttribute("title", "Verificação da API desativada");
  for (const theme of ["light", "dark"]) {
    await page.evaluate(
      (value) => (document.documentElement.dataset.theme = value),
      theme,
    );
    expect(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
    await dialog.screenshot({
      path: `/tmp/agenda-client-tags-20261019-4A580m/booking-narrow-${theme}.png`,
    });
  }
  expect(checks).toBe(0);
  await dialog
    .getByRole("button", { name: "Fechar", exact: true })
    .last()
    .click();
});
async function login(page: Page) {
  await page.goto("/?date=2040-01-10");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Agendar", exact: true }),
  ).toBeVisible();
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  return {
    "X-CSRFToken": (await (await page.request.get("/api/session/")).json())
      .csrf,
  };
}
test("booking layout, optional discount, full service name and reduced motion", async ({
  page,
}) => {
  await login(page);
  await page.getByRole("button", { name: "Agendar", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const service = dialog.getByRole("combobox", {
    name: "Tipo de serviço",
    exact: true,
  });
  await service.fill("ATENDIMENTO QA PRESTAÇÃO");
  const option = dialog
    .getByRole("option")
    .filter({ hasText: "ATENDIMENTO QA PRESTAÇÃO" });
  const name = await option.textContent();
  expect(name).toBeTruthy();
  await option.click();
  await dialog.getByRole("heading").first().click();
  const price = dialog.getByLabel("Valor do atendimento (R$)", { exact: true });
  const a = await service.boundingBox(),
    b = await price.boundingBox();
  expect(a && b).toBeTruthy();
  expect(b!.y).toBeGreaterThan(a!.y);
  expect(Math.abs(a!.width - b!.width)).toBeLessThan(3);
  await expect(dialog.getByLabel("Desconto", { exact: true })).toHaveCount(0);
  const add = dialog.getByRole("button", {
    name: "Adicionar desconto",
    exact: true,
  });
  await expect(add).toHaveAttribute("aria-expanded", "false");
  await add.click();
  await expect(add).toHaveCount(0);
  await dialog.getByLabel("Desconto", { exact: true }).selectOption("percent");
  await dialog.getByLabel("Desconto (%)", { exact: true }).fill("10");
  await dialog
    .getByRole("button", { name: "Remover desconto", exact: true })
    .click();
  await expect(dialog.getByLabel("Desconto", { exact: true })).toHaveCount(0);
  await dialog
    .getByRole("button", { name: "Adicionar valor extra", exact: true })
    .click();
  await expect(dialog.getByLabel("Descrição do valor extra 1")).toBeVisible();
  const display = dialog.locator(".service-selected-display");
  await expect(display).toHaveAttribute("data-overflow", "true");
  await service.locator("..").hover();
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(
    await display
      .locator("span")
      .evaluate((el) => getComputedStyle(el).animationName),
  ).toBe("none");
  await page.screenshot({
    path: "/tmp/agenda-client-tags-20261019-4A580m/booking-layout.png",
  });
  await dialog
    .getByRole("button", { name: "Fechar", exact: true })
    .last()
    .click();
});

test("duplicate client independent edits, API disabled and manual contract groups with combined filters", async ({
  page,
}) => {
  test.setTimeout(90000);
  const headers = await login(page);
  const stamp = Date.now();
  let copy: any, group: any;
  const clients = await (await page.request.get("/api/clients/")).json();
  const source = clients.find((c: any) => c.code === "TAG-BOUND-20261019");
  expect(source).toBeTruthy();
  try {
    await page
      .getByRole("button", { name: "Clientes e contratos", exact: true })
      .click();
    await page
      .getByPlaceholder("Buscar empresa ou documento…")
      .fill(source.data.name);
    await page
      .getByRole("button", {
        name: `Duplicar ${source.data.name}`,
        exact: true,
      })
      .click();
    let dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByLabel("Desabilitar verificação na API para este cliente"),
    ).toBeChecked();
    const name = `Unidade independente QA ${stamp}`;
    await dialog
      .getByLabel("Nome da empresa / unidade", { exact: true })
      .fill(name);
    await dialog
      .getByLabel("Endereço completo", { exact: true })
      .fill("Rua da unidade independente, 99");
    await dialog
      .getByLabel("Código do cliente", { exact: true })
      .fill(`COPY-${stamp}`);
    const response = page.waitForResponse(
      (r) =>
        /\/api\/clients\/\d+\/$/.test(r.url()) &&
        r.request().method() === "PATCH",
    );
    await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
    const saved = await response;
    expect(saved.status()).toBe(200);
    copy = await saved.json();
    await expect(dialog).toHaveCount(0);
    expect(copy.external_id).toBeNull();
    expect(copy.api_reference_id).toBe(source.external_id);
    expect(copy.match_status).toBe("disabled");
    const original = await (
      await page.request.get(`/api/clients/${source.id}/`)
    ).json();
    expect(original.code).toBe(source.code);
    expect(original.data.address).toBe(source.data.address);
    await page
      .getByRole("button", { name: "Grupos de contratos", exact: true })
      .click();
    await page
      .getByLabel("Novo tipo", { exact: true })
      .fill(`Grupo QA ${stamp}`);
    const created = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/contract-types/") &&
        r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    group = await (await created).json();
    expect(group.available_in_api).toBe(true);
    await page.getByRole("button", { name: "Clientes", exact: true }).click();
    await page
      .getByPlaceholder("Buscar empresa ou documento…")
      .fill(name);
    await page
      .getByRole("button", { name: `Abrir ${name}`, exact: true })
      .click();
    dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: /^Contratos \(/ }).click();
    await dialog.getByLabel("Definir contratos somente nesta agenda").check();
    await dialog
      .getByRole("checkbox", { name: "Impressoras", exact: true })
      .check();
    await dialog
      .getByRole("checkbox", { name: `Grupo QA ${stamp}`, exact: true })
      .check();
    await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await page
      .getByRole("combobox", { name: "Tipo de contrato", exact: true })
      .selectOption("prestacao");
    await page.getByText(/^Combinar contratos/).click();
    await page
      .getByRole("checkbox", { name: "Impressoras", exact: true })
      .check();
    await page
      .getByRole("checkbox", { name: `Grupo QA ${stamp}`, exact: true })
      .check();
    await expect(
      page.getByRole("button", { name: `Abrir ${name}`, exact: true }),
    ).toBeVisible();
    const filtered = await page.request.post("/api/clients/search/", {
      headers,
      data: {
        status: "all",
        contracts: ["prestacao", "impressoras", group.name],
      },
    });
    expect(
      (await filtered.json()).results.some((c: any) => c.id === copy.id),
    ).toBe(true);
    await page.screenshot({
      path: "/tmp/agenda-client-tags-20261019-4A580m/clients-groups.png",
    });
  } finally {
    if (copy) {
      const current = await (
        await page.request.get(`/api/clients/${copy.id}/`)
      ).json();
      await page.request.patch(`/api/clients/${copy.id}/`, {
        headers,
        data: { version: current.version, active: false },
      });
    }
    if (group)
      await page.request.delete(`/api/contract-types/${group.id}/`, {
        headers,
      });
  }
});

test("user groups tab, member selection, independent permissions and storage measurement", async ({
  page,
}) => {
  test.setTimeout(90000);
  const headers = await login(page);
  const name = `Equipe QA ${Date.now()}`;
  let group: any;
  const users = await (await page.request.get("/api/users/")).json();
  const tech = users.find((u: any) => u.username === "tags-layout-qa");
  try {
    await page
      .getByRole("button", { name: "Usuários e permissões", exact: true })
      .click();
    await page.getByRole("tab", { name: "Grupos", exact: true }).click();
    await page.getByLabel("Novo grupo", { exact: true }).fill(name);
    await page.getByRole("checkbox", { name: tech.name, exact: true }).check();
    const created = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/user-groups/") &&
        r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    const response = await created;
    expect(response.status()).toBe(201);
    group = await response.json();
    await expect(page.getByRole("row").filter({ hasText: name })).toContainText(
      tech.name,
    );
    await page
      .getByRole("tab", { name: "Usuários e permissões", exact: true })
      .click();
    await page
      .getByRole("combobox", { name: "Equipe", exact: true })
      .selectOption(group.key);
    await expect(
      page.getByRole("row").filter({ hasText: tech.username }),
    ).toContainText(name);
    const after = await (
      await page.request.get(`/api/users/${tech.id}/`)
    ).json();
    expect(after.capabilities).toEqual(tech.capabilities);
    expect(after.role).toBe(tech.role);
    await page
      .getByRole("button", { name: `Editar ${tech.name}`, exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("checkbox", { name, exact: true }),
    ).toBeChecked();
    await dialog
      .getByRole("button", { name: "Fechar", exact: true })
      .last()
      .click();
    await page
      .getByRole("button", { name: "Configurações", exact: true })
      .click();
    const storage = page.getByRole("region", {
      name: "Armazenamento do sistema",
    });
    await expect(storage).toBeVisible();
    await expect(
      storage.getByText("Volume total", { exact: true }),
    ).toBeVisible({ timeout: 45000 });
    await expect(
      storage.getByText("Banco de dados", { exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: "/tmp/agenda-client-tags-20261019-4A580m/storage.png",
      fullPage: true,
    });
  } finally {
    if (group) {
      const groups = await (
        await page.request.get("/api/user-groups/?include_inactive=1")
      ).json();
      const current = groups.find((g: any) => g.id === group.id);
      await page.request.patch(`/api/user-groups/${group.id}/`, {
        headers,
        data: { version: current.version, active: false, members: [] },
      });
    }
  }
});
