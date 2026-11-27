import {test,expect,type Page} from '@playwright/test';
import {setup} from './agenda118-helpers';
import {moveProposal} from '../src/moveProposal';
test.use({baseURL:'http://127.0.0.1:8021'});
async function fixture(page:Page,canCreate=true){
 const {boot,job,person}=await setup(page);
 const other=boot.directory.find((u:any)=>u.is_technician&&!u.is_extra_technician&&u.id!==person.id);
 const day='2030-05-20',at=(t:string)=>`${day}T${t}:00-03:00`;
 const done={...job,id:990126,technician:person.id,technician_name:person.name,client_name:'Concluído QA126',starts_at:at('14:00'),ends_at:at('15:00'),work_started_at:at('14:31'),completed_at:`${day}T14:34:20-03:00`,occupied_until:`${day}T14:34:20-03:00`,status:'completed'};
 const source={...job,id:990127,technician:other.id,technician_name:other.name,client_name:'Mover QA126',starts_at:at('14:00'),ends_at:at('14:30'),work_started_at:null,completed_at:null,status:'scheduled',version:1};
 await page.route('**/api/bootstrap/',r=>r.fulfill({json:{...boot,user:{...boot.user,capabilities:{...boot.user.capabilities,reschedule_appointments:true,create_appointments:canCreate}},directory:[person,other],company:{...boot.company,agenda_hours:{'0':[{open:'14:00',close:'18:00',on_call:false}]}}}}));
 await page.route('**/api/appointments/?**',r=>r.fulfill({json:[done,source]}));
 await page.route('**/api/calendar-blocks/?**',r=>r.fulfill({json:{reservations:[],absences:[]}}));
 let sent:any=null;
 await page.route(`**/api/appointments/${source.id}/`,async r=>{if(r.request().method()==='PATCH'){sent=r.request().postDataJSON();await r.fulfill({json:{...source,...sent,version:2}});}else await r.fulfill({json:source});});
 await page.reload();const target=page.locator('.technician-day').filter({has:page.locator('.appointment').filter({hasText:'Concluído QA126'})});
 await expect(target.locator('.free-tail')).toContainText('14:35 - Livre - 15:00');
 return{target,source,person,getSent:()=>sent};
}
test('arraste no trecho 14:35 sugere 25 minutos e permite editar duração',async({page},info)=>{
 const f=await fixture(page);
 await page.locator('.appointment').filter({hasText:'Mover QA126'}).dragTo(f.target.locator('.free-tail'));
 const dialog=page.getByRole('dialog',{name:'Confirmar reagendamento'});
 await expect(dialog).toContainText('14:35–15:00');const duration=dialog.getByRole('combobox',{name:'Duração prevista',exact:true});await expect(duration).toHaveValue('25 minutos');
 await duration.fill('00:20');await duration.press('Tab');await expect(dialog).toContainText('14:35–14:55');
 await page.screenshot({path:info.outputPath('duracao-reagendamento.png')});
 await dialog.getByRole('button',{name:'Confirmar reagendamento',exact:true}).click();await expect.poll(f.getSent).not.toBeNull();
 expect(f.getSent().starts_at).toBe('2030-05-20T17:35:00.000Z');expect(f.getSent().ends_at).toBe('2030-05-20T17:55:00.000Z');expect(f.getSent().technician).toBe(f.person.id);
});
test('arraste na célula parcial também usa o trecho livre para quem só reagenda',async({page})=>{
 const f=await fixture(page,false);const transfer=await page.evaluateHandle(()=>new DataTransfer());await transfer.evaluate((d,id)=>d.setData('text/plain',String(id)),f.source.id);
 await f.target.locator('[data-slot-hour="14:00"]').dispatchEvent('drop',{dataTransfer:transfer});
 const dialog=page.getByRole('dialog',{name:'Confirmar reagendamento'});await expect(dialog).toContainText('14:35–15:00');
 await expect(dialog.getByRole('combobox',{name:'Duração prevista',exact:true})).toHaveValue('25 minutos');
 await dialog.getByRole('button',{name:'Confirmar reagendamento',exact:true}).click();await expect.poll(f.getSent).not.toBeNull();expect(f.getSent().ends_at).toBe('2030-05-20T18:00:00.000Z');
});
test('propostas preservam durações que cabem e arraste por data',()=>{
 const start=new Date('2030-05-20T14:35:00-03:00');expect(moveProposal(start,15*60000,'2030-05-20T15:00:00-03:00').end.getTime()-start.getTime()).toBe(15*60000);
 expect(moveProposal(start,30*60000).adjusted).toBe(false);expect(moveProposal(start,30*60000).end.getTime()-start.getTime()).toBe(30*60000);
 expect(moveProposal(start,30*60000,'2030-05-20T15:00:00-03:00').adjusted).toBe(true);
});
