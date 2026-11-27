import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true, executablePath:'/usr/bin/chromium'});
const page=await browser.newPage({viewport:{width:1180,height:900}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
try {
 const session=await(await page.request.get('http://127.0.0.1:8021/api/session/')).json();
 const login=await page.request.post('http://127.0.0.1:8021/api/login/',{headers:{'X-CSRFToken':session.csrf},data:{username:'batch136qa',password:'Synthetic-QA136-only-45792!'}});assert.equal(login.status(),200);
 let count=0;
 await page.route('**/api/client-email-notices/',r=>r.fulfill({json:{unread:count,clients:[1]}}));
 for(const width of [820,1180,1440,1920])for(const unread of [0,3,120]) {
  count=unread;await page.setViewportSize({width,height:900});
  await page.goto('http://127.0.0.1:8021/');await page.getByRole('button',{name:'Agendar',exact:true}).waitFor();
  const open=page.getByRole('button',{name:'Abrir menu',exact:true});if(await open.isVisible())await open.click();
  const clients=page.locator('.sidebar nav button').filter({hasText:'Clientes e contratos'});
  await clients.waitFor();
  const badge=page.locator('.client-email-count');if(unread)await badge.waitFor();else assert.equal(await badge.count(),0);
  for(const theme of ['light','dark']) {
   await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
   const rects=await page.locator('.sidebar nav .nav-item > button:first-child').evaluateAll(bs=>bs.map(b=>{let s=b.querySelector('svg'),l=b.querySelector('.nav-label'),badge=b.parentElement.querySelector('.client-email-count');return {text:l.textContent,icon:s.getBoundingClientRect().toJSON(),label:l.getBoundingClientRect().toJSON(),badge:badge?.getBoundingClientRect().toJSON(),button:b.getBoundingClientRect().toJSON()};}));
   const first=rects[0];for(const row of rects){assert.ok(row.icon.width>15,`Invisible icon: ${row.text}`);assert.ok(Math.abs(row.icon.x-first.icon.x)<1,`Misaligned icon: ${row.text}`);assert.ok(row.label.x>=row.icon.right+5);if(row.badge)assert.ok(row.label.right<=row.badge.x,`Badge overlaps label: ${row.text}`);}
   const extra=page.locator('.extra-technicians-toggle');assert.equal(await extra.innerText(),'');assert.equal(await extra.locator('svg').count(),1);assert.match(await extra.getAttribute('aria-label'),/técnicos extras/);assert.equal(await extra.getAttribute('title'),await extra.getAttribute('aria-label'));
   const b=await extra.boundingBox();assert.ok(Math.abs(b.width-b.height)<1,'Extra technician button should be square');
   if(width===1180&&unread<=3)await page.screenshot({path:`../.runtime/client-menu-icon-137-20261106/${theme}-${unread}.png`});
  }
  const extra=page.locator('.extra-technicians-toggle');const before=await extra.getAttribute('aria-pressed');await extra.click();assert.notEqual(await extra.getAttribute('aria-pressed'),before);await extra.click();assert.equal(await extra.getAttribute('aria-pressed'),before);
  console.log(`PASS width=${width} badge=${unread}: both themes, aligned visible icons, separate badge, icon-only working toggle`);
 }
 await page.locator('.sidebar nav button').filter({hasText:'Clientes e contratos'}).click();await page.getByRole('button',{name:'Serviços com cota',exact:true}).waitFor();assert.deepEqual(errors,[]);
 console.log('PASS clients navigation; no JS errors; 24 visual configurations checked.');
}finally{await browser.close()}
