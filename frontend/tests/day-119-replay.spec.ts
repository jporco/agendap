import {test,expect} from '@playwright/test';
import fs from 'node:fs';
import {setup} from './agenda118-helpers';
test.use({baseURL:'http://127.0.0.1:8021'});
const path='../.runtime/agenda-day-119-20261031/private-production-replay.json';
test('conferência isolada dos dados da imagem de 30/10 sem modificar o servidor',async({page},info)=>{
 test.skip(!fs.existsSync(path),'Local private replay is optional outside this QA run');
 const data=JSON.parse(fs.readFileSync(path,'utf8'));const {boot}=await setup(page);await page.route('**/api/bootstrap/',r=>r.fulfill({json:{...data.boot,user:boot.user}}));await page.route('**/api/appointments/?**',r=>r.fulfill({json:data.jobs}));await page.route('**/api/calendar-blocks/?**',r=>r.fulfill({json:data.blocks}));await page.goto('/?date=2026-10-30&view=day');await expect(page.locator('.day-board')).toBeVisible();for(const id of [251,105]){const row=data.jobs.find((x:any)=>x.id===id);expect(row).toBeTruthy();const card=page.locator('.schedule-event.is-multiday').filter({has:page.getByRole('button',{name:`Abrir atendimento #${row.identifier}: ${row.client_name}`,exact:true})}).first();await expect(card).toBeVisible();expect((await card.locator('.appointment').boundingBox())!.height).toBeLessThan(40);}
 for(const hour of ['19','20','21','22','23'])await expect(page.locator(`.schedule-cell[data-slot-hour="${hour}:00"]`)).toHaveCount(0);
 await page.screenshot({path:info.outputPath('production-day30-replay.png'),fullPage:true});
});
