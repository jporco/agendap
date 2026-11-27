import {test,expect} from '@playwright/test';
import {setup} from './agenda118-helpers';
test.use({baseURL:'http://127.0.0.1:8021'});
for(const status of ['traveling','working','paused'])test(`editar atendimento ${status} pelo formulário normal`,async({page})=>{
 const {job,boot}=await setup(page);
 const catalog=await (await page.request.get('/api/services/')).json();
 const service=(Array.isArray(catalog)?catalog:catalog.results).find((s:any)=>s.active);
 const row={...job,service:service.id,service_name:service.name,status,completed_at:null,version:1};
 await page.route('**/api/appointments/?**',r=>r.fulfill({json:[row]}));
 await page.route(`**/api/appointments/${row.id}/`,async r=>{
  if(r.request().method()==='PATCH'){
   const body=r.request().postDataJSON();expect(body.description).toBe('Instrução ajustada em andamento');
   expect(body.work_started_at).toBeUndefined();expect(body.status).toBeUndefined();
   await r.fulfill({json:{...row,...body,version:2}});
  }else await r.fulfill({json:row});
 });
 await page.reload();await page.locator('.appointment').first().click();
 await page.getByRole('button',{name:'Editar / reagendar',exact:true}).click();
 const form=page.getByRole('dialog').filter({has:page.getByText('Agenda e deslocamento',{exact:true})});
 await expect(form).toBeVisible();
 await page.getByRole('textbox',{name:'O que deve ser feito',exact:true}).fill('Instrução ajustada em andamento');
 const result=page.waitForResponse(r=>r.url().endsWith(`/api/appointments/${row.id}/`)&&r.request().method()==='PATCH');
 await form.getByRole('button',{name:/Salvar/}).click();await result;
});
