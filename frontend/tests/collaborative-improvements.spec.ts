import { test, expect } from "@playwright/test";

test.use({baseURL:"http://127.0.0.1:8021"});
async function login(page:any) {
  await page.goto("/?date=2054-05-18");
  await page.getByLabel("Usuário",{exact:true}).fill("androidqaadmin");
  await page.getByLabel("Senha",{exact:true}).fill("QA-only-admin-439482!");
  await page.getByRole("button",{name:"Entrar",exact:true}).click();
  await expect(page.getByRole("button",{name:"Agendar",exact:true})).toBeVisible();
  const session=await(await page.request.get("/api/session/")).json();
  const user=await(await page.request.get(`/api/users/${session.user.id}/`)).json();
  return {user,headers:{"X-CSRFToken":session.csrf}};
}
for(const theme of ["light","dark"]) {
  test(`edit a reservation preserves identity and attribution (${theme})`,async({page},info)=>{
    const {user,headers}=await login(page);
    let reservation:any;
    try {
      const permission=await page.request.patch(`/api/users/${user.id}/`,{headers,data:{permission_overrides:{...user.permission_overrides,reserve_slots:true}}});expect(permission.status()).toBe(200);
      await page.evaluate(value=>localStorage.setItem("agenda-theme",value),theme);
      const boot=await(await page.request.get("/api/bootstrap/")).json();const tech=boot.directory.find((t:any)=>t.username==="mobileqa"||t.name==="Android QA");expect(tech).toBeTruthy();
      const created=await page.request.post("/api/reservations/",{headers,data:{technician:tech.id,starts_at:"2054-05-18T09:00:00-03:00",ends_at:"2054-05-18T09:30:00-03:00",note:"QA reserva editável"}});expect(created.status(),await created.text()).toBe(201);reservation=await created.json();
      await page.reload();await page.locator(".reservation-card").filter({hasText:"QA reserva edit"}).click();
      const detail=page.getByRole("dialog",{name:"Horário reservado",exact:true});await detail.getByRole("button",{name:"Editar reserva",exact:true}).click();
      const editor=page.getByRole("dialog",{name:"Editar reserva",exact:true});
      await expect(page.locator("dialog[open]")).toHaveCount(1);
      await expect(editor.getByLabel("Duração prevista",{exact:true})).toHaveValue("30 minutos");
      await editor.getByLabel("Início da reserva",{exact:true}).fill("10:15");await editor.getByLabel("Motivo",{exact:true}).fill("QA motivo corrigido");
      await page.screenshot({path:info.outputPath(`reservation-${theme}.png`)});
      await editor.getByRole("button",{name:"Salvar reserva",exact:true}).click();await expect(editor).toHaveCount(0);
      const blocks=await(await page.request.get("/api/calendar-blocks/?start=2054-05-18&end=2054-05-19")).json();const updated=blocks.reservations.find((r:any)=>r.id===reservation.id);expect(updated.note).toBe("QA motivo corrigido");expect(updated.created_at).toBe(reservation.created_at);expect(updated.created_by).toBe(reservation.created_by);expect(updated.starts_at).toContain("T13:15:");expect(updated.version).toBe(reservation.version+1);reservation=updated;
      await page.locator(".reservation-card").filter({hasText:"QA motivo"}).click();await page.getByRole("dialog").getByRole("button",{name:"Agendar neste horário",exact:true}).click();
      const form=page.getByRole("dialog",{name:"Novo atendimento",exact:true});await expect(form.getByLabel("Horário de início",{exact:true})).toHaveValue("10:15");await form.getByRole("button",{name:"Fechar painel",exact:true}).click();
    }finally{
      if(reservation)await page.request.delete(`/api/reservations/${reservation.id}/`,{headers,data:{version:reservation.version}});
      await page.request.patch(`/api/users/${user.id}/`,{headers,data:{permission_overrides:user.permission_overrides}});
    }
  });
}
test("only the right-hand toolbar button controls the sidebar, including narrow layout",async({page})=>{
  await login(page);await expect(page.locator(".sidebar .nav-close")).toHaveCount(0);
  const toggle=page.locator(".nav-toggle");await expect(toggle).toHaveCount(1);
  for(const width of [1440,390]){await page.setViewportSize({width,height:900});await toggle.click();const open=await toggle.getAttribute("aria-expanded");await toggle.click();await expect(toggle).toHaveAttribute("aria-expanded",open==="true"?"false":"true");await expect(toggle).toBeInViewport();}
});

test("real joint and solo QA orders are identified in the calendar", async ({page},info) => {
  await login(page);
  for(const [id,mode,label] of [[427,"joint","Conjunto"],[428,"solo","Individual"]] as const) {
    const response=await page.request.get(`/api/appointments/${id}/`);expect(response.status()).toBe(200);
    const job=await response.json();expect(job.execution_mode).toBe(mode);
    const day=await page.evaluate(value=>{const d=new Date(value);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;},job.starts_at);
    await page.goto(`/?date=${day}`);
    const cards=page.locator(`.day-board .appointment.execution-${mode}`);await expect(cards.first()).toBeVisible();
    await expect(cards.first()).toContainText(label);
    if(mode==="joint")expect(await cards.first().evaluate(el=>getComputedStyle(el).backgroundImage)).toContain("linear-gradient");
    await page.screenshot({path:info.outputPath(`${mode}-calendar.png`)});
  }
});
