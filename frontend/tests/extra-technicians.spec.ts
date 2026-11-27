import { test, expect } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:8021" });

async function login(page: any, username = "androidqaadmin", password = "QA-only-admin-439482!") {
  await page.goto("/?date=2029-11-20");
  await page.getByLabel("Usuário", { exact: true }).fill(username);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  return { "X-CSRFToken": (await (await page.request.get("/api/session/")).json()).csrf };
}

test("extra classification, opt-in, all calendar views and independent picker", async ({ page, browser }) => {
  test.setTimeout(90000);
  const headers = await login(page);
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const original = boot.user.permission_overrides;
  const selfUrl = `/api/users/${boot.user.id}/`;
  const clients = await (await page.request.get("/api/clients/")).json();
  const client = clients.find((row: any) => row.code === "QA-ANDROID");
  const service = (await (await page.request.get("/api/services/")).json()).find((row: any) => row.name === "Serviço Android QA");
  const regular = boot.directory.find((row: any) => row.name === "Android QA");
  const token = Date.now();
  const users: any[] = [], jobs: any[] = [];
  const context = await browser.newContext({ baseURL: "http://127.0.0.1:8021", timezoneId: "America/Sao_Paulo" });
  const other = await context.newPage();
  async function createUser(name: string, role: string, technician: boolean) {
    const response = await page.request.post("/api/users/", { headers, data: {
      username: `${name}-${token}`, first_name: `${name} QA ${token}`, password: "QA-extra-only-47291!",
      role, specialty: "external", is_technician: technician, is_extra_technician: false,
    }});
    expect(response.status()).toBe(201);
    const row = await response.json(); users.push(row); return row;
  }
  async function book(tech: number, hour: string) {
    const response = await page.request.post("/api/appointments/", { headers, data: {
      client: client.id, service: service.id, technician: tech, description: `Extras QA ${token}`,
      starts_at: `2029-11-20T${hour}:00:00-03:00`, ends_at: `2029-11-20T${Number(hour) + 1}:00:00-03:00`,
    }});
    expect(response.status()).toBe(201);
    const row = await response.json(); jobs.push(row); return row;
  }
  try {
    const reset = await page.request.patch(selfUrl, { headers, data: { permission_overrides: { ...original, schedule_extra_technicians: false } } });
    expect(reset.status()).toBe(200);
    const extra = await createUser("Extra", "technician", true);
    const viewer = await createUser("Viewer", "attendant", false);
    const normalJob = await book(regular.id, "09");
    await page.reload();
    await expect(page.getByRole("button", {name:"Ver técnicos extras", exact:true})).toHaveCount(0);
    await page.getByRole("button", {name:"Usuários e permissões", exact:true}).click();
    await page.getByRole("button", {name:`Editar ${extra.name}`, exact:true}).click();
    let panel = page.getByRole("dialog");
    await panel.getByLabel("Recebe atendimentos como técnico extra", {exact:true}).check();
    await expect(panel.getByLabel("Recebe atendimentos como técnico", {exact:true})).not.toBeChecked();
    await panel.getByRole("button", {name:"Salvar", exact:true}).click();
    await expect(panel).toHaveCount(0);
    const saved = await (await page.request.get(`/api/users/${extra.id}/`)).json();
    expect(saved.is_extra_technician).toBe(true);
    expect(saved.is_technician).toBe(true);
    await page.getByRole("button", {name:`Editar ${boot.user.name}`, exact:true}).click();
    panel = page.getByRole("dialog");
    if (!boot.user.first_name) await panel.getByLabel("Nome", {exact:true}).fill("Admin QA");
    const permission = panel.locator(".permission-row").filter({hasText:"Ver e agendar para técnicos extras"}).getByRole("switch");
    await expect(permission).not.toBeChecked();
    await expect(permission).toBeEnabled();
    await expect(panel.locator(".permission-row").filter({hasText:"Gerenciar usuários e permissões"}).getByRole("switch")).toBeDisabled();
    await permission.check();
    await panel.getByRole("button", {name:"Salvar", exact:true}).click();
    await expect(panel).toHaveCount(0);
    const extraJob = await book(extra.id, "10");
    await page.getByRole("button", {name:/^Agenda(?: \d+)?$/}).click();
    await page.getByRole("button", {name:"Atualizar agenda", exact:true}).click();
    const normalCard = page.getByRole("button", {name:`Abrir atendimento #${normalJob.identifier}: ${normalJob.client_name}`, exact:true});
    const extraCard = page.getByRole("button", {name:`Abrir atendimento #${extraJob.identifier}: ${extraJob.client_name}`, exact:true});
    await expect(normalCard).toBeVisible();
    await expect(extraCard).toHaveCount(0);
    const toggle = page.getByRole("button", {name:"Ver técnicos extras", exact:true});
    const toggleBox = await toggle.boundingBox(), addBox = await page.getByRole("button", {name:"Agendar", exact:true}).boundingBox();
    expect(toggleBox!.x + toggleBox!.width).toBeLessThanOrEqual(addBox!.x);
    await page.getByRole("button", {name:"Agendar", exact:true}).click();
    panel = page.getByRole("dialog");
    await expect(panel.getByRole("combobox", {name:"Técnico responsável"}).locator(`option[value="${extra.id}"]`)).toHaveText(`${extra.name} · técnico extra`);
    await panel.getByRole("button", {name:"Fechar painel", exact:true}).click();
    for (const view of ["Dia", "Semana", "Mês"]) {
      await page.getByRole("button", {name:view, exact:true}).click();
      await expect(normalCard).toBeVisible();
      await expect(extraCard).toHaveCount(0);
      await page.getByRole("button", {name:"Ver técnicos extras", exact:true}).click();
      await expect(extraCard).toBeVisible();
      if (view === "Dia") {
        await expect(page.locator(".extra-technician .schedule-tech-head")).toContainText("Técnico extra");
        const headings = await page.locator(".schedule-tech-head strong").allTextContents();
        expect(headings.at(-1)).toBe(extra.name);
        await page.screenshot({path:test.info().outputPath("day.png"), fullPage:true});
      }
      await page.getByRole("button", {name:"Ocultar técnicos extras", exact:true}).click();
      await expect(extraCard).toHaveCount(0);
    }
    await login(other, viewer.username, "QA-extra-only-47291!");
    await expect(other.getByRole("button", {name:"Ver técnicos extras", exact:true})).toHaveCount(0);
    await expect(other.getByRole("button", {name:`Abrir atendimento #${extraJob.identifier}: ${extraJob.client_name}`, exact:true})).toHaveCount(0);
    await other.getByRole("button", {name:"Agendar", exact:true}).click();
    await expect(other.getByRole("dialog").getByRole("combobox", {name:"Técnico responsável"}).locator(`option[value="${extra.id}"]`)).toHaveCount(0);
  } finally {
    await context.close();
    for (const job of jobs) {
      const current = await (await page.request.get(`/api/appointments/${job.id}/`)).json();
      expect((await page.request.post(`/api/appointments/${job.id}/permanent-delete/`, {headers, data:{version:current.version}})).status()).toBe(204);
    }
    for (const row of users) expect((await page.request.delete(`/api/users/${row.id}/`, {headers})).status()).toBe(204);
    expect((await page.request.patch(selfUrl, {headers, data:{permission_overrides:original, first_name:boot.user.first_name}})).status()).toBe(200);
  }
});
