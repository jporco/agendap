import {test,expect,type Page} from '@playwright/test';
import {setup} from './agenda118-helpers';
import {monitorItems} from '../src/monitor/slots';
test.use({baseURL:'http://127.0.0.1:8021'});
async function fixture(page:Page,count:number,withBlocks=false){
 const {boot,job,person}=await setup(page,false,false);await page.clock.install({time:new Date('2030-05-20T15:30:00Z')});
 const day='2030-05-20',at=(minute:number)=>`${day}T${String(Math.floor(minute/60)).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}:00-03:00`;
 const techs=Array.from({length:count},(_,i)=>({...person,id:990133+i,name:i===1?'Elias Garcia Silva':`Técnico completo ${i+1}`,is_extra_technician:false}));
 let jobs=techs.flatMap((tech,i)=>Array.from({length:i===1?18:i===0?7:2},(_,n)=>({...job,id:980000+i*100+n,identifier:`FIT${i}-${n}`,technician:tech.id,technician_name:tech.name,client_name:`CLIENTE COMPLETO PARA CONFERÊNCIA ${i}-${n}`,starts_at:at(8*60+n*25),ends_at:at(8*60+n*25+15),work_started_at:at(8*60+n*25),completed_at:at(8*60+n*25+15),status:'completed',client_business_hours_enabled:true,client_business_hours:{},partner_ids:[],partner_names:[]})));
 await page.route('**/api/bootstrap/',r=>r.fulfill({json:{...boot,directory:techs,user:{...boot.user,capabilities:{...boot.user.capabilities,view_team:true,schedule_extra_technicians:true,reserve_slots:true}},company:{...boot.company,fleet_enabled:false,agenda_hours:{'0':[{open:'09:00',close:'12:00',on_call:false},{open:'14:00',close:'18:00',on_call:false}]}}}}));
 await page.route('**/api/appointments/?**',r=>r.fulfill({json:jobs}));await page.route('**/api/calendar-blocks/?**',r=>r.fulfill({json:{reservations:withBlocks?[{id:991133,technician:techs[1].id,technician_name:techs[1].name,starts_at:at(16*60),ends_at:at(16*60+30),created_at:at(9*60),creator_name:'Gerência QA',note:'Reserva de conferência',version:1}]:[],absences:withBlocks?[{id:992133,technician:techs[1].id,kind:'vacation',starts_at:at(17*60),ends_at:at(18*60),note:'Férias de conferência'}]:[]}}));await page.route('**/api/monitor/weather/',r=>r.fulfill({json:{available:false}}));
 await page.route('**/api/agenda-activity/',r=>r.fulfill({json:[]}));
 await page.route('**/api/booking-drafts/',r=>r.fulfill({json:[]}));
 await page.goto('/monitor');await expect(page.locator('.monitor-col')).toHaveCount(count);await expect(page.locator('.monitor-card')).toHaveCount(jobs.length);await expect(page.locator('.monitor-free').filter({hasText:/14:55\s*-\s*Livre\s*-\s*15:00/})).toHaveCount(1);
 return {expected:jobs.length,update:()=>{jobs=[...jobs,{...jobs[0],id:970133,client_name:'ATENDIMENTO RECEBIDO AGORA',starts_at:at(17*60),ends_at:at(17*60+10),work_started_at:at(17*60),completed_at:at(17*60+10)}];},at};
}
async function metrics(page:Page){return page.locator('.monitor-cols').evaluate(node=>{const board=node.getBoundingClientRect();return{height:node.clientHeight,scroll:node.scrollHeight,rows:node.querySelectorAll(':scope>.monitor-board-row').length,columns:[...node.querySelectorAll('.monitor-col')].map(col=>{const stack=col.querySelector('.monitor-stack')!;const r=stack.getBoundingClientRect();return{height:stack.clientHeight,scroll:stack.scrollHeight,overflow:getComputedStyle(stack).overflowY,cards:[...stack.querySelectorAll('.monitor-card,.monitor-free,.monitor-hold,.monitor-absence')].map(card=>{const x=card.getBoundingClientRect();return{top:x.top-r.top,bottom:x.bottom-r.top,height:x.height}})}}),top:board.top,bottom:board.bottom};});}
for(const count of [3,5])test(`até cinco ajusta todos os itens sem rolagem: ${count} técnicos`,async({page},info)=>{
 const f=await fixture(page,count);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 for(const [width,height] of [[1222,535],[500,600],[900,360]]){
  await page.setViewportSize({width,height});await expect.poll(async()=>{const m=await metrics(page);return Math.max(m.scroll-m.height,...m.columns.map(c=>c.scroll-c.height));}).toBeLessThanOrEqual(1).catch(async error=>{console.log(JSON.stringify({width,height,metrics:await metrics(page),style:await page.locator('.monitor-cols').evaluate(el=>({css:el.getAttribute('style'),rows:[...el.querySelectorAll('.monitor-board-row')].map(row=>({height:row.getBoundingClientRect().height,cols:[...row.querySelectorAll('.monitor-col')].map(c=>({height:c.getBoundingClientRect().height,scroll:c.scrollHeight,header:c.querySelector('.monitor-tech')?.getBoundingClientRect().height}))}))}))}));await page.screenshot({path:info.outputPath('failed-fit.png')});throw error;});
  const m=await metrics(page);expect(m.rows).toBe(1);expect(m.bottom).toBeLessThanOrEqual(height);await expect(page.locator('.monitor-card')).toHaveCount(f.expected);
  for(const col of m.columns){expect(col.overflow).not.toBe('auto');for(const card of col.cards){expect(card.top).toBeGreaterThanOrEqual(-1);expect(card.bottom).toBeLessThanOrEqual(col.height+1);}}
  await page.screenshot({path:info.outputPath(`monitor-${count}-${width}x${height}.png`)});
 }
 const oldFree=page.locator('.monitor-free').filter({hasText:/11:00\s*-\s*Livre\s*-\s*12:00/});await expect(oldFree.first()).toBeVisible();await page.clock.fastForward(30*60*1000);await expect(oldFree).toHaveCount(0);
 expect(errors).toEqual([]);
});
test('mais de cinco quebra em quatro ou cinco por linha e permite só rolagem geral',async({page},info)=>{
 const f=await fixture(page,10);
 for(const [width,height,perRow] of [[500,600,5],[390,590,4]]){
  await page.setViewportSize({width,height});await expect.poll(async()=>page.locator('.monitor-board-row').first().locator('.monitor-col').count()).toBeGreaterThanOrEqual(4);
  const m=await metrics(page);expect(m.rows).toBeGreaterThan(1);expect(m.columns.every(c=>c.scroll<=c.height+1)).toBe(true);await expect(page.locator('.monitor-card')).toHaveCount(f.expected);expect(await page.locator('.monitor-cols').evaluate(el=>getComputedStyle(el).overflowY)).toBe('auto');
  await page.screenshot({path:info.outputPath(`monitor-10-${width}.png`)});
 }
 f.update();await page.clock.runFor(5100);await expect(page.locator('.monitor-card')).toHaveCount(f.expected+1);
});
test('trechos livres após conclusão respeitam segundos, conflitos e tolerância de uma hora',()=>{
 const day='2030-05-20',hours={agenda_hours:{'0':[{open:'10:00',close:'12:00',on_call:false}]}};const jobs=[{id:1,starts_at:`${day}T10:19:00-03:00`,ends_at:`${day}T10:39:20-03:00`,status:'completed'}];
 const at=(time:string)=>+new Date(`${day}T${time}:00-03:00`);const free=(now:number)=>monitorItems(day,hours,jobs,[],[],now).filter(i=>i.kind==='free');
 expect(free(at('10:40'))).toContainEqual({kind:'free',label:'10:40 · 11:00',at:`${day}T10:40:00`,start:'10:40',end:'11:00'});expect(free(at('11:59')).some(i=>i.start==='10:40')).toBe(true);expect(free(at('12:00')).some(i=>i.start==='10:40')).toBe(false);
 expect(monitorItems(day,hours,[{...jobs[0],status:'working'}],[],[],at('10:40')).filter(i=>i.kind==='free').some(i=>i.start==='10:40')).toBe(false);
 expect(monitorItems(day,hours,jobs,[{id:2,starts_at:`${day}T10:45:00-03:00`,ends_at:`${day}T11:00:00-03:00`}],[],at('10:40')).some(i=>i.kind==='free'&&i.start==='10:40')).toBe(false);
});

test('reservas e folgas cabem, e o relógio não refaz o encaixe a cada segundo',async({page},info)=>{
 await page.setViewportSize({width:500,height:600});await fixture(page,5,true);
 await expect(page.locator('.monitor-hold')).toHaveCount(1);await expect(page.locator('.monitor-absence')).toHaveCount(1);
 await expect.poll(async()=>{const m=await metrics(page);return Math.max(m.scroll-m.height,...m.columns.map(c=>c.scroll-c.height));}).toBeLessThanOrEqual(1);
 await page.clock.pauseAt(await page.evaluate(()=>Date.now()+1000));
 await page.evaluate(()=>{(window as any).fitWrites=0;const observer=new MutationObserver(rows=>{(window as any).fitWrites+=rows.length});observer.observe(document.querySelector('.monitor-cols')!,{attributes:true,attributeFilter:['style']});(window as any).fitObserver=observer;});
 await page.clock.runFor(1200);expect(await page.evaluate(()=>(window as any).fitWrites)).toBe(0);await page.evaluate(()=>(window as any).fitObserver.disconnect());await page.screenshot({path:info.outputPath('five-with-blocks.png')});
});

test("consultas sem mudanças preservam o encaixe e espaçam o contador mensal", async ({ page }) => {
  let stats = 0;
  let polls = 0;
  await page.route("**/api/monitor/month-stats/", (route) => {
    stats++;
    return route.fulfill({ json: { technicians: {} } });
  });
  page.on("request", (request) => {
    if (request.url().includes("presentation=calendar") &&
        new URL(request.url()).pathname === "/api/appointments/") polls++;
  });
  await fixture(page, 5);
  await expect.poll(() => stats).toBeGreaterThan(0);
  await page.clock.pauseAt(new Date("2030-05-20T15:30:03Z"));
  await page.locator(".monitor-cols").evaluate((board) => {
    board.dataset.fitWrites = "0";
    new MutationObserver((changes) => {
      board.dataset.fitWrites = String(Number(board.dataset.fitWrites) + changes.length);
    }).observe(board, { attributes: true, attributeFilter: ["style"] });
  });
  const before = { stats, polls };
  for (let i = 0; i < 3; i++) {
    const loaded = page.waitForResponse((res) => res.url().includes("presentation=calendar"));
    await page.clock.runFor(5000);
    await (await loaded).finished();
    await page.waitForTimeout(180);
    await page.clock.runFor(100);
  }
  const writes = Number(await page.locator(".monitor-cols").getAttribute("data-fit-writes"));
  console.log(JSON.stringify({ polls: polls - before.polls, monthly: stats - before.stats, writes }));
  expect(polls - before.polls).toBe(3);
  expect(stats - before.stats).toBe(0);
  expect(writes).toBe(0);
});
