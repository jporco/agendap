import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,executablePath:'/usr/bin/chromium'});
const page=await browser.newPage({viewport:{width:1366,height:900}});page.setDefaultTimeout(15000);
const errors=[],failed=[];page.on('pageerror',e=>errors.push(e.message));page.on('response',r=>{if(r.url().includes('agenda.cominformatica.com')&&r.status()>=500)failed.push({url:new URL(r.url()).pathname,status:r.status()});});
try{for(const [name,path] of [['agenda','/'],['monitor','/monitor']]){const response=await page.goto('https://agenda.cominformatica.com'+path,{waitUntil:'networkidle'});assert.equal(response.status(),200);await page.locator('input[type=password]').waitFor();await page.screenshot({path:`../.runtime/client-menu-icon-137-20261106/public-${name}-login.png`});}assert.deepEqual(errors,[]);assert.deepEqual(failed,[]);console.log('Public agenda and monitor rendered their login forms; no JavaScript error or HTTP 500.');}finally{await browser.close();}
