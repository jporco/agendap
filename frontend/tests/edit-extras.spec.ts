import {
  test,
  expect,
  type Page,
  type APIRequestContext,
  request,
} from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
const password = "QA-edit-extras-only-83927!";
async function login(
  page: Page,
  username = "androidqaadmin",
  secret = "QA-only-admin-439482!",
) {
  await page.goto("/?date=2040-01-10");
  await page.getByLabel("Usuário", { exact: true }).fill(username);
  await page.getByLabel("Senha", { exact: true }).fill(secret);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Agendar", exact: true }),
  ).toBeVisible();
}
async function adminApi() {
  const api = await request.newContext({ baseURL: "http://127.0.0.1:8021" });
  const token = (await (await api.get("/api/session/")).json()).csrf;
  const auth = await api.post("/api/login/", {
    headers: { "X-CSRFToken": token },
    data: { username: "androidqaadmin", password: "QA-only-admin-439482!" },
  });
  expect(auth.ok(), await auth.text()).toBe(true);
  return {
    api,
    headers: {
      "X-CSRFToken": (await (await api.get("/api/session/")).json()).csrf,
    },
  };
}
async function fixture(
  api: APIRequestContext,
  headers: Record<string, string>,
  overrides: Record<string, boolean> = {},
) {
  const response = await api.post("/api/users/", {
    headers,
    data: {
      username: `extras-ui-${Date.now()}`,
      password,
      first_name: `Extras QA ${Date.now()}`,
      role: "technician",
      is_technician: true,
      permission_overrides: overrides,
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  const user = await response.json();
  const clients = await (await api.get("/api/clients/")).json(),
    services = await (await api.get("/api/services/")).json();
  const created = await api.post("/api/appointments/", {
    headers,
    data: {
      technician: user.id,
      client: clients.find((c: any) => c.code === "QA-ANDROID").id,
      service: services.find((s: any) => s.name === "Serviço Android QA").id,
      starts_at: "2040-01-10T10:00:00-03:00",
      ends_at: "2040-01-10T11:00:00-03:00",
      price: "180",
      description: "Validar edição dos valores extras no formulário",
      initial_charges: [{ label: "Peça original", amount: "10" }],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  return { user, job: await created.json() };
}
async function cleanup(
  api: APIRequestContext,
  headers: Record<string, string>,
  job: any,
  user: any,
) {
  if (job) {
    const current = await (
      await api.get(`/api/appointments/${job.id}/`)
    ).json();
    expect(
      (
        await api.post(`/api/appointments/${job.id}/permanent-delete/`, {
          headers,
          data: {
            version: current.version,
            reason: "Limpeza de fixture isolada de edição dos extras QA",
          },
        })
      ).status(),
    ).toBe(204);
  }
  if (user)
    expect(
      (await api.delete(`/api/users/${user.id}/`, { headers })).status(),
    ).toBe(204);
  await api.dispose();
}
async function edit(page: Page, job: any) {
  await page
    .getByRole("button", {
      name: `Abrir atendimento #${job.identifier}: ${job.client_name}`,
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Editar / reagendar", exact: true })
    .click();
  return page.getByRole("dialog");
}
for (const theme of ["light", "dark"])
  test(`editar extras e adicionar junto com desconto e instruções (${theme})`, async ({
    page,
  }) => {
    const { api, headers } = await adminApi();
    let job: any, user: any;
    try {
      ({ job, user } = await fixture(api, headers));
      await login(page);
      await page.evaluate(
        (value) => (document.documentElement.dataset.theme = value),
        theme,
      );
      let dialog = await edit(page, job);
      await expect(
        dialog.getByLabel("Descrição do valor extra 1", { exact: true }),
      ).toHaveValue("Peça original");
      await dialog
        .getByLabel("Descrição do valor extra 1", { exact: true })
        .fill("Peça revisada");
      await dialog
        .getByLabel("Valor extra 1 (R$)", { exact: true })
        .fill("12.50");
      await dialog
        .getByRole("button", { name: "Adicionar valor extra", exact: true })
        .click();
      await dialog
        .getByLabel("Descrição do valor extra 2", { exact: true })
        .fill("Transporte");
      await dialog.getByLabel("Valor extra 2 (R$)", { exact: true }).fill("25");
      await dialog
        .getByRole("button", { name: "Adicionar valor extra", exact: true })
        .click();
      await dialog
        .getByRole("button", { name: "Remover valor extra 3", exact: true })
        .click();
      await dialog
        .getByRole("button", { name: "Adicionar desconto", exact: true })
        .click();
      await dialog
        .getByLabel("Desconto", { exact: true })
        .selectOption("percent");
      await dialog.getByLabel("Desconto (%)", { exact: true }).fill("10");
      await dialog
        .getByRole("textbox", { name: "O que deve ser feito", exact: true })
        .fill("Descrição e valores revisados na mesma operação");
      const saved = page.waitForResponse(
        (r) =>
          r.url().endsWith(`/api/appointments/${job.id}/`) &&
          r.request().method() === "PATCH",
      );
      await dialog
        .getByRole("button", { name: "Salvar alterações", exact: true })
        .click();
      const response = await saved;
      expect(response.status(), await response.text()).toBe(200);
      const updated = await response.json();
      expect(updated.charges.map((c: any) => c.amount)).toEqual([
        "12.50",
        "25.00",
      ]);
      expect(updated.charges[0].id).toBe(job.charges[0].id);
      expect(updated.discount_type).toBe("percent");
      expect(updated.version).toBe(job.version + 1);
      job = updated;
      await page
        .getByRole("button", { name: "Editar / reagendar", exact: true })
        .click();
      dialog = page.getByRole("dialog");
      await expect(
        dialog.getByLabel("Valor extra 1 (R$)", { exact: true }),
      ).toHaveValue("12.50");
      await expect(
        dialog.getByLabel("Valor extra 2 (R$)", { exact: true }),
      ).toHaveValue("25.00");
      await dialog.screenshot({
        path: test.info().outputPath(`extras-${theme}.png`),
      });
      await dialog
        .getByRole("button", { name: "Adicionar valor extra", exact: true })
        .click();
      await dialog.getByRole("button", { name: "Fechar", exact: true }).click();
      expect(
        (await (await api.get(`/api/appointments/${job.id}/`)).json()).charges,
      ).toHaveLength(2);
    } finally {
      await cleanup(api, headers, job, user);
    }
  });
for (const scenario of [
  { name: "somente adicionar", add: true, edit: false },
  { name: "somente editar", add: false, edit: true },
  { name: "sem permissão de extras", add: false, edit: false },
])
  test(`permissões independentes: ${scenario.name}`, async ({ page }) => {
    const { api, headers } = await adminApi();
    let job: any, user: any;
    try {
      ({ job, user } = await fixture(api, headers, {
        add_charges: scenario.add,
        edit_charges: scenario.edit,
        edit_appointments: !scenario.add && !scenario.edit,
        change_prices: false,
        apply_discounts: false,
      }));
      await login(page, user.username, password);
      const dialog = await edit(page, job);
      const existing = dialog.getByLabel("Valor extra 1 (R$)", { exact: true });
      if (scenario.edit) await expect(existing).toBeEnabled();
      else await expect(existing).toBeDisabled();
      const add = dialog.getByRole("button", {
        name: "Adicionar valor extra",
        exact: true,
      });
      if (scenario.add) {
        await add.click();
        await dialog
          .getByLabel("Descrição do valor extra 2", { exact: true })
          .fill("Novo com permissão");
        await dialog
          .getByLabel("Valor extra 2 (R$)", { exact: true })
          .fill("9");
      } else await expect(add).toHaveCount(0);
      if (scenario.edit) await existing.fill("30");
      if (!scenario.add && !scenario.edit)
        await dialog
          .getByRole("textbox", { name: "O que deve ser feito", exact: true })
          .fill("Texto autorizado sem alterar extras");
      const saved = page.waitForResponse(
        (r) =>
          r.url().endsWith(`/api/appointments/${job.id}/`) &&
          r.request().method() === "PATCH",
      );
      await dialog
        .getByRole("button", { name: "Salvar alterações", exact: true })
        .click();
      const response = await saved;
      expect(response.status(), await response.text()).toBe(200);
      job = await response.json();
      expect(job.charges).toHaveLength(scenario.add ? 2 : 1);
      expect(job.charges[0].amount).toBe(scenario.edit ? "30.00" : "10.00");
    } finally {
      await cleanup(api, headers, job, user);
    }
  });

test("extras em execução mantêm início e exigem motivo", async ({ page }) => {
  const { api, headers } = await adminApi();
  let job: any, user: any;
  let technician: APIRequestContext | undefined;
  try {
    ({ job, user } = await fixture(api, headers));
    technician = await request.newContext({ baseURL: "http://127.0.0.1:8021" });
    const csrf = (await (await technician.get("/api/session/")).json()).csrf;
    expect(
      (
        await technician.post("/api/login/", {
          headers: { "X-CSRFToken": csrf },
          data: { username: user.username, password },
        })
      ).status(),
    ).toBe(200);
    const techHeaders = {
      "X-CSRFToken": (await (await technician.get("/api/session/")).json())
        .csrf,
    };
    const started = await technician.post(
      `/api/appointments/${job.id}/transition/`,
      {
        headers: techHeaders,
        data: { version: job.version, status: "working" },
      },
    );
    expect(started.status(), await started.text()).toBe(200);
    job = await started.json();
    const originalStart = job.work_started_at;
    await login(page);
    await page
      .getByRole("button", {
        name: `Abrir atendimento #${job.identifier}: ${job.client_name}`,
        exact: true,
      })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByRole("button", {
        name: "Editar instruções do atendimento",
        exact: true,
      })
      .click();
    await dialog.getByLabel("Valor extra 1 (R$)", { exact: true }).fill("18");
    await dialog
      .getByRole("button", { name: "Adicionar valor extra", exact: true })
      .click();
    await dialog
      .getByLabel("Descrição do valor extra 2", { exact: true })
      .fill("Material durante execução");
    await dialog.getByLabel("Valor extra 2 (R$)", { exact: true }).fill("6");
    await dialog
      .getByRole("textbox", { name: "Motivo da alteração", exact: true })
      .fill("Material adicional autorizado no atendimento");
    const saved = page.waitForResponse(
      (r) =>
        r.url().endsWith(`/api/appointments/${job.id}/correct/`) &&
        r.request().method() === "POST",
    );
    await dialog
      .getByRole("button", { name: "Salvar correção", exact: true })
      .click();
    const response = await saved;
    expect(response.status(), await response.text()).toBe(200);
    job = await response.json();
    expect(job.charges.map((c: any) => c.amount)).toEqual(["18.00", "6.00"]);
    expect(job.work_started_at).toBe(originalStart);
    expect(job.status).toBe("working");
  } finally {
    await technician?.dispose();
    await cleanup(api, headers, job, user);
  }
});

test("editor de cliente não oferece agrupamento antigo e preserva contratos", async ({
  page,
}) => {
  await login(page);
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  await page
    .getByRole("button", { name: "Clientes e contratos", exact: true })
    .click();
  const clients = await (await page.request.get("/api/clients/")).json();
  const client = clients.find((c: any) => c.code === "QA-ANDROID");
  await page
    .getByRole("button", { name: `Abrir ${client.data.name}`, exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel(/Grupo \/ proprietário/)).toHaveCount(0);
  await dialog.getByRole("button", { name: /^Contratos \(/ }).click();
  await expect(
    dialog.getByRole("checkbox", { name: "Prestação", exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("checkbox", { name: "Impressoras", exact: true }),
  ).toBeVisible();
});
