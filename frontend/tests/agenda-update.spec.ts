import {test,expect} from '@playwright/test';
test.use({baseURL:'http://127.0.0.1:8021'});
test('agenda compacta, atualização, arraste exato, monitor e tela pequena',async({page})=>{
  const failures:string[]=[];page.on('pageerror',e=>failures.push(e.message));
  await page.goto('/');await page.getByLabel('Usuário',{exact:true}).fill('androidqaadmin');await page.getByLabel('Senha',{exact:true}).fill('QA-only-admin-439482!');await page.getByRole('button',{name:'Entrar',exact:true}).click();
  await expect(page.locator('.day-board')).toBeVisible();
  expect(await page.getByText('PLANEJAMENTO DA EQUIPE',{exact:true}).count()).toBe(0);
  const day=new Date();day.setDate(day.getDate()+45);day.setHours(14,0,0,0);const key=day.toLocaleDateString('sv-SE');
  await page.getByLabel('Ir para data').fill(key);
  const call=async(path:string,body?:unknown,method='GET')=>page.evaluate(async({path,body,method})=>{const csrf=document.cookie.split('; ').find(x=>x.startsWith('csrftoken='))?.split('=')[1]||'';const response=await fetch(path,{method,headers:{'Content-Type':'application/json','X-CSRFToken':csrf},...(body?{body:JSON.stringify(body)}:{})});if(!response.ok)throw Error(await response.text());return response.status===204?null:response.json();},{path,body,method});
  const clients=await call('/api/clients/'),services=await call('/api/services/'),boot=await call('/api/bootstrap/');
  const tech=boot.directory.find((t:any)=>t.is_technician);
  const base={client:clients[0].id,service:services[0].id,technician:tech.id,description:'Verificação da agenda compacta'};
  const ids:number[]=[];
  try{
    const first=await call('/api/appointments/',{...base,starts_at:day.toISOString(),ends_at:new Date(day.getTime()+3600000).toISOString()},'POST');ids.push(first.id);
    const next=await call('/api/appointments/',{...base,starts_at:new Date(day.getTime()+3600000).toISOString(),ends_at:new Date(day.getTime()+5400000).toISOString()},'POST');ids.push(next.id);
    await expect(page.locator('.schedule-cell .appointment')).toHaveCount(2,{timeout:12000});
    const card=page.locator('.schedule-cell .appointment').first();await expect(card).toContainText('60 min');await expect(card).toContainText('Agendado por');await expect(card).toContainText(clients[0].data.address || 'Endereço não informado');
    const destination=page.locator('.schedule-cell').filter({has:page.locator('.schedule-slot-head > span').getByText('16:00',{exact:true})}).first();
    await card.dragTo(destination);const dialog=page.getByRole('dialog');await expect(dialog).toContainText('16:00');await dialog.getByRole('button',{name:'Personalizar horário',exact:true}).click();await expect(dialog.locator('input[type=datetime-local]')).toBeVisible();await dialog.getByRole('button',{name:'Cancelar',exact:true}).click();
    await card.dragTo(destination);await page.getByRole('dialog').getByRole('button',{name:'Confirmar reagendamento',exact:true}).click();
    await expect.poll(async()=>{const row=await call(`/api/appointments/${first.id}/`);return new Date(row.starts_at).getHours()+':'+new Date(row.starts_at).getMinutes();}).toBe('16:0');
    await page.setViewportSize({width:390,height:844});await expect(page.locator('.technician-day').first()).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect(await page.locator('.schedule-cell .appointment').first().evaluate(n=>n.scrollHeight<=n.clientHeight+1)).toBe(true);
    await page.screenshot({path:'../.runtime/qa/agenda-update-mobile.png',fullPage:true});
    const popupPromise=page.waitForEvent('popup');await page.getByRole('button',{name:'Modo monitor',exact:true}).click();const monitor=await popupPromise;await expect(monitor.locator('.monitor-mode .day-board')).toBeVisible();await expect(monitor.locator('.sidebar')).toBeHidden();await monitor.close();
    expect(failures).toEqual([]);
  }finally{for(const id of ids){const row=await call(`/api/appointments/${id}/`);if(row.status==='scheduled')await call(`/api/appointments/${id}/`,{version:row.version,reason:'Encerramento do teste isolado da agenda'},'DELETE');}}
});

test('colunas se empilham conforme a largura e a quantidade de técnicos',async({page})=>{
  await page.route('**/api/bootstrap/',async route=>{
    const response=await route.fetch();const boot=await response.json();
    const tech=boot.directory.find((t:any)=>t.is_technician);
    boot.directory=boot.directory.filter((t:any)=>!t.is_technician || t.id===tech.id);
    for(let i=1;i<=4;i++)boot.directory.push({...tech,id:999990+i,name:'Técnico QA '+i});
    await route.fulfill({response,json:boot});
  });
  await page.goto('/');await page.getByLabel('Usuário',{exact:true}).fill('androidqaadmin');await page.getByLabel('Senha',{exact:true}).fill('QA-only-admin-439482!');await page.getByRole('button',{name:'Entrar',exact:true}).click();
  await expect(page.locator('.technician-day')).toHaveCount(5);
  await expect(page.locator('.day-board')).not.toHaveClass(/stacked/);
  await page.setViewportSize({width:820,height:900});
  await expect(page.locator('.day-board')).toHaveClass(/stacked/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.setViewportSize({width:1440,height:1000});
  await expect(page.locator('.day-board')).not.toHaveClass(/stacked/);
});
