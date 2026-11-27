import {test,expect} from '@playwright/test';
import {setup} from './agenda118-helpers';
test.use({baseURL:'http://127.0.0.1:8021'});
for(const surface of ['agenda','monitor'])test(`liberação fecha após 10s; bloqueio permanece e novo bloqueio cancela o prazo antigo · ${surface}`,async({page})=>{
 await setup(page);await page.clock.install();await page.clock.pauseAt(Date.now()+1000);
 let state={version:1,active:true,starts_on:'2030-05-20',ends_on:'2035-01-01',starts_at:'2030-05-20T00:00:00-03:00',expires_at:'2035-01-02T00:00:00-03:00',actor:'Gerência QA'};
 await page.route('**/api/agenda-lock/',r=>r.fulfill({json:state}));await page.route('**/api/monitor/weather/',r=>r.fulfill({json:{available:false}}));
 await page.goto(surface==='monitor'?'/monitor':'/?date=2030-05-20');
 const blocked=page.getByRole('dialog',{name:'Agenda bloqueada momentaneamente',exact:true}),released=page.getByRole('dialog',{name:'Agenda liberada',exact:true});
 await expect(blocked).toBeVisible();await page.clock.runFor(12000);await expect(blocked).toBeVisible();await blocked.getByRole('button',{name:'OK',exact:true}).click();
 const update=async(active:boolean)=>{state={...state,version:state.version+1,active};await page.evaluate(()=>window.dispatchEvent(new Event('agenda-lock-changed')));};
 await update(false);await expect(released).toBeVisible();await page.clock.runFor(9999);await expect(released).toBeVisible();await page.clock.runFor(1);await expect(released).toHaveCount(0);
 await update(true);await expect(blocked).toBeVisible();await blocked.getByRole('button',{name:'OK',exact:true}).click();
 await update(false);await expect(released).toBeVisible();await page.clock.runFor(5000);await released.getByRole('button',{name:'OK',exact:true}).click();await expect(released).toHaveCount(0);
 await update(true);await expect(blocked).toBeVisible();await page.clock.runFor(11000);await expect(blocked).toBeVisible();
});
test('calendário consulta apenas regulares e acomoda meses com seis linhas sem cortar datas ou legenda',async({page},info)=>{
 await setup(page);await page.route('**/api/monitor/weather/',r=>r.fulfill({json:{available:false}}));let requests:string[]=[];
 await page.route('**/api/agenda-availability/?**',r=>{const url=new URL(r.request().url());requests.push(url.search);const month=url.searchParams.get('month');const days=Array.from({length:30},(_,n)=>({date:`${month}-${String(n+1).padStart(2,'0')}`,available:n!==2,free_slots:n===2?0:2}));return r.fulfill({json:{days}});});
 await page.goto('/monitor');await page.getByRole('button',{name:'Abrir calendário de disponibilidade',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Calendário da agenda',exact:true});
 await dialog.getByRole('combobox',{name:'Ano',exact:true}).selectOption('2030');await dialog.getByRole('combobox',{name:'Mês',exact:true}).selectOption('9');await expect(dialog.locator('[data-date="2030-09-03"]')).toHaveClass(/is-full/);await expect(dialog.locator('[data-date="2030-09-04"]')).toHaveClass(/has-space/);expect(requests.every(q=>q.includes('regular_only=1')&&!q.includes('extras=1'))).toBe(true);
 for(const [width,height] of [[1440,1000],[1024,590],[900,480],[640,360],[390,590]]){
  await page.setViewportSize({width,height});await expect(dialog.locator('.calendar-date')).toHaveCount(30);
  const metrics=await dialog.evaluate(el=>{const r=el.getBoundingClientRect(),nodes=[...el.querySelectorAll('.calendar-date,.calendar-legend,.monitor-calendar-nav')].map(n=>{const x=n.getBoundingClientRect();return {top:x.top,bottom:x.bottom,left:x.left,right:x.right,height:x.height};});return{top:r.top,bottom:r.bottom,scroll:el.scrollHeight,client:el.clientHeight,nodes}});
  expect(metrics.top).toBeGreaterThanOrEqual(0);expect(metrics.bottom).toBeLessThanOrEqual(height);expect(metrics.scroll).toBeLessThanOrEqual(metrics.client+1);
  for(const node of metrics.nodes){expect(node.top).toBeGreaterThanOrEqual(metrics.top);expect(node.bottom).toBeLessThanOrEqual(metrics.bottom);expect(node.height).toBeGreaterThanOrEqual(16);}
  await page.screenshot({path:info.outputPath(`calendar-${width}x${height}.png`)});
 }
 await page.setViewportSize({width:1024,height:590});await dialog.locator('[data-date="2030-09-04"]').click();await expect(dialog).toHaveCount(0);
});
