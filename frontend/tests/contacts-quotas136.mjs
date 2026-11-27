import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser=await chromium.launch({headless:true,executablePath:"/usr/bin/chromium"});
const page=await browser.newPage({viewport:{width:1280,height:850}});const errors=[];page.on("pageerror",e=>errors.push(e.message));
let read=[],selected=[1],promoted=false;
const change={id:7,client:1,client_name:"Cliente Um",previous_email:"antigo@example.invalid",email:"novo@example.invalid",actor:"Técnico Um",permanent:false,note:"",occurred_at:"2037-02-01T13:00:00Z",created_at:"2037-02-01T13:00:00Z",identifier:"0026001",can_promote:true,client_version:4,current_email:"antigo@example.invalid",promoted_at:null,promoted_by:""};
await page.route("**/api/**",async route=>{const req=route.request(),u=new URL(req.url());let result;
if(u.pathname==="/api/client-email-notices/")result={unread:read.length?0:1,clients:read.length?[]:[1]};
else if(u.pathname==="/api/clients/1/history/")result={client:{id:1,name:"Cliente Um",code:"001",email:promoted?change.email:change.previous_email,phone:"5332001000",address:"Rua QA",contact:"Contato",version:4},email_changes:[{...change,promoted_at:promoted?change.created_at:null,can_promote:!promoted,promoted_by:promoted?"Gerência":""}],events:[]};
else if(u.pathname==="/api/client-email-notices/7/"){const b=req.postDataJSON();if(b.action==="seen")read.push(7);else{assert.equal(b.version,4);promoted=true;}result={};}
else if(u.pathname==="/api/service-quotas/"){if(req.method()==="POST"){const b=req.postDataJSON();assert.deepEqual(b.expected_clients,[1]);selected=b.clients;result={ok:true};}else{if(u.searchParams.get("q")==="antigo")await new Promise(r=>setTimeout(r,600));result={next:null,results:[{id:1,name:u.searchParams.get("q")==="antigo"?"Resposta antiga":"Computadores",limit:5,period:"month",excess_price:"80.00",clients:selected.map(id=>({id,name:id===1?"Cliente Um":"Cliente Dois",realized:2,scheduled:1,balance:3,realized_excess:0,excess_billed:"0.00"}))}]};}}
else throw Error(u.pathname);await route.fulfill({json:result});});
try{
await page.goto("http://127.0.0.1:5178/tests/harness/contacts-quotas136.html");
await page.getByRole("button",{name:"1 alterações de e-mail dos clientes"}).click();
await page.getByText("antigo@example.invalid",{exact:true}).waitFor();await page.getByRole("button",{name:"Tornar permanente",exact:true}).click();
await page.getByRole("button",{name:"Confirmar e-mail permanente",exact:true}).click();await page.getByText(/Tornado permanente por Gerência/).waitFor();assert(promoted);assert.deepEqual(read,[7]);
await page.getByRole("button",{name:"Fechar dados do cliente"}).click();await page.getByRole("button",{name:"Clientes vinculados",exact:true}).click();await page.getByRole("checkbox",{name:"Cliente Dois",exact:true}).check();await page.getByRole("button",{name:"Salvar vínculos",exact:true}).click();await page.waitForFunction(()=>document.body.dataset.refreshed==="true");assert.deepEqual(selected,[1,2]);
await page.getByRole("button",{name:"Pesquisar serviços e clientes com cota"}).click();await page.getByLabel("Pesquisar cotas",{exact:true}).fill("antigo");await page.waitForTimeout(240);await page.getByLabel("Pesquisar cotas",{exact:true}).fill("novo");await page.waitForTimeout(850);assert.equal(await page.getByText("Resposta antiga").count(),0);
for(const theme of ["light","dark"]){await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.setViewportSize({width:390,height:844});await page.getByRole("button",{name:"Abrir cliente",exact:true}).click();await page.getByRole("dialog",{name:"Dados do cliente"}).waitFor();assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:`../.runtime/batch-136/contacts-quotas-${theme}.png`});await page.getByRole("button",{name:"Fechar dados do cliente"}).click();}
assert.deepEqual(errors,[]);console.log("Passed: email history, silent receipt, versioned promotion, quota membership, stale search, light/dark mobile layout.");
}finally{await browser.close();}
