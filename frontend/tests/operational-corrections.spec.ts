import { test, expect } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
test("editar instruções em execução, avisar técnico e desfazer início", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const cookies = await page.context().cookies();
  const headers = { "X-CSRFToken": cookies.find(c => c.name === "csrftoken")!.value };
  const call = async (path: string, body?: any) => {
    const response = body ? await page.request.post(path, { headers, data: body }) : await page.request.get(path);
    expect(response.ok(), await response.text()).toBeTruthy(); return response.json();
  };
  const clients = await call("/api/clients/"), services = await call("/api/services/");
  const auth = await call("/api/mobile/login/", { username: "mobileqa", password: "QA-only-test-934873!", api_key: "android-qa-key-only-not-for-production-123456789" });
  const tech = auth.user;
  const day = new Date(); day.setDate(day.getDate()+650); day.setHours(10,0,0,0);
  let job = await call("/api/appointments/", {client: clients[0].id, service: services[0].id, technician: tech.id, starts_at: day.toISOString(), ends_at: new Date(+day+3600000).toISOString(), description: "Instrução original QA"});
  try {
    const started = await page.request.post(`/api/appointments/${job.id}/transition/`, { headers: { Authorization: `Bearer ${auth.token}` }, data: { version: job.version, status: "working", location: {latitude: -29.5,longitude: -51.1,accuracy:12,captured_at:new Date().toISOString()} } });
    expect(started.ok(), await started.text()).toBeTruthy();job = await started.json();
    await page.getByLabel("Ir para data").fill(day.toLocaleDateString("sv-SE"));
    // Cards may omit descriptions; use the isolated date's single appointment.
    await expect(page.locator(".schedule-cell .appointment")).toHaveCount(1,{timeout:12000});
    await page.locator(".schedule-cell .appointment").first().click();
    let panel = page.getByRole("dialog");
    await panel.getByRole("button",{name:"Editar instruções do atendimento",exact:true}).click();
    await panel.getByRole("textbox",{name:"O que deve ser feito",exact:true}).fill("Verificar também o segundo computador QA");
    await panel.getByRole("textbox",{name:"Motivo da alteração",exact:true}).fill("Cliente pediu tarefa adicional");
    await panel.getByRole("button",{name:"Salvar correção",exact:true}).click();
    await expect(panel.getByText("Verificar também o segundo computador QA",{exact:true})).toBeVisible();
    job = await call(`/api/appointments/${job.id}/`);expect(job.status).toBe("working");
    await panel.getByRole("button",{name:"Desfazer início",exact:true}).click();
    await panel.getByRole("textbox",{name:"Motivo da alteração",exact:true}).fill("Técnico iniciou o atendimento errado");
    await panel.getByRole("button",{name:"Confirmar retorno a agendado",exact:true}).click();
    await expect(panel.getByRole("button",{name:"Editar / reagendar",exact:true})).toBeVisible();
    job = await call(`/api/appointments/${job.id}/`);expect(job.status).toBe("scheduled");
    expect(job.events.some((e:any)=>e.kind==="start_reverted")).toBe(true);
    await page.screenshot({path:"../.runtime/qa/correction-160.png",fullPage:true});
  } finally {
    job = await call(`/api/appointments/${job.id}/`);
    if(job.status==="working")job=await call(`/api/appointments/${job.id}/undo_start/`,{version:job.version,reason:"Encerramento do teste QA"});
    const cancelled = await page.request.delete(`/api/appointments/${job.id}/`,{headers,data:{version:job.version,reason:"Encerramento do teste QA"}});
    expect(cancelled.status()).toBe(204);
  }
});
