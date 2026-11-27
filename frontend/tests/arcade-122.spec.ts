import {test,expect} from '@playwright/test';
import {setup} from './agenda118-helpers';
import {Game} from '../src/arcade/engine';
test.use({baseURL:'http://127.0.0.1:8021'});
async function open(page:any){await page.locator('body').click({position:{x:600,y:140}});await page.keyboard.type('creditos');await expect(page.locator('.arcade-screen')).toBeVisible();}
async function reveal(page:any){await page.keyboard.press('Space');await page.keyboard.press('Space');await expect(page.getByRole('button',{name:'Iniciar partida',exact:true})).toBeVisible();}
test('secret is lazy, ignores fields, opens credits and keyboard reveal; local rules and saving',async({page},info)=>{
 const chunks:string[]=[];page.on('request',r=>{if(r.url().includes('/Arcade-'))chunks.push(r.url());});
 await setup(page);expect(chunks).toHaveLength(0);
 await page.evaluate(()=>{const input=document.createElement('input');input.id='qa-typing';document.body.append(input);input.focus();});
 await page.keyboard.type('creditos');await expect(page.locator('.arcade-screen')).toHaveCount(0);expect(chunks).toHaveLength(0);
 await page.locator('#qa-typing').evaluate(e=>e.remove());await open(page);
 await expect(page.locator('.arcade-credit')).toContainText('Luã Jesus');
 await page.locator('.arcade-screen').evaluate(e=>Promise.all(e.getAnimations().map(a=>a.finished)));
 await page.screenshot({path:info.outputPath('credits.png')});await reveal(page);
 await expect.poll(()=>chunks.length).toBe(2);
 await page.getByRole('button',{name:'Iniciar partida',exact:true}).click();
 await expect(page.getByRole('button',{name:'Pausar',exact:true})).toBeVisible();
 const before=await page.locator('canvas').evaluate((e:HTMLCanvasElement)=>e.toDataURL());
 await page.keyboard.press('ArrowLeft');
 await expect.poll(()=>page.locator('canvas').evaluate((e:HTMLCanvasElement)=>e.toDataURL())).not.toBe(before);
 await page.keyboard.press('KeyP');await expect(page.getByRole('button',{name:'Continuar',exact:true})).toBeVisible();
 const paused=await page.locator('canvas').evaluate((e:HTMLCanvasElement)=>e.toDataURL());await page.waitForTimeout(950);
 expect(await page.locator('canvas').evaluate((e:HTMLCanvasElement)=>e.toDataURL())).toBe(paused);
 await page.screenshot({path:info.outputPath('arcade.png')});
 await page.keyboard.press('KeyP');await page.keyboard.press('Space');
 await page.getByRole('button',{name:'Encerrar',exact:true}).click();
 await expect(page.getByRole('status').filter({hasText:'Partida salva'})).toBeVisible();
 await page.getByRole('button',{name:'Histórico',exact:true}).click();await expect(page.locator('.arcade-score-list li').first()).toBeVisible();
 await page.keyboard.press('Escape');await expect(page.locator('.arcade-screen')).toHaveCount(0);
});
test('monitor readonly can play locally and never writes; responsive screen',async({page},info)=>{
 await setup(page,true);await page.goto('/monitor');
 await expect(page.locator('.monitor-wall')).toBeVisible();await open(page);await reveal(page);
 const writes:string[]=[];page.on('request',r=>{if(r.url().includes('/api/arcade/')&&r.method()==='POST')writes.push(r.url());});
 await page.setViewportSize({width:430,height:780});
 await page.getByRole('button',{name:'Iniciar partida',exact:true}).click();
 await page.keyboard.press('Space');await page.getByRole('button',{name:'Encerrar',exact:true}).click();
 await expect(page.locator('.arcade-caption').filter({hasText:'Modo somente visualização'})).toBeVisible();
 expect(writes).toEqual([]);
 expect(await page.locator('dialog').evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
 await page.screenshot({path:info.outputPath('small.png')});await page.keyboard.press('Escape');await expect(page.locator('dialog.arcade-screen')).toHaveCount(0);
});
test('blur pauses and double-space repeat does not reveal; failed save retry remains available',async({page})=>{
 await setup(page);await open(page);
 await page.keyboard.down('Space');await page.keyboard.down('Space');await page.keyboard.up('Space');
 await expect(page.locator('.arcade-content')).toHaveCount(0);await page.waitForTimeout(450);await reveal(page);
 await page.getByRole('button',{name:'Iniciar partida',exact:true}).click();await expect(page.getByRole('button',{name:'Pausar',exact:true})).toBeVisible();
 await page.evaluate(()=>{Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>false});window.dispatchEvent(new Event('blur'));});
 await expect(page.getByRole('button',{name:'Continuar',exact:true})).toBeVisible();
 await page.route('**/api/arcade/finish/',r=>r.abort());await page.getByRole('button',{name:'Encerrar',exact:true}).click();
 await expect(page.getByText('Sem confirmação do servidor.',{exact:false})).toBeVisible();
 await page.getByRole('button',{name:'Sair sem salvar',exact:true}).click();await expect(page.locator('.arcade-screen')).toHaveCount(0);
});
test('deterministic engine collision, four-row clear, increasing score',()=>{
 const g=new Game(123);g.board=Array.from({length:20},(_,i)=>i<16?Array(10).fill(0):[1,1,1,1,0,1,1,1,1,1]);
 g.piece=[[1],[1],[1],[1]];g.x=4;g.y=0;g.act('H');expect(g.lines).toBe(4);expect(g.score).toBe(800);
 for(let i=0;i<100&&!g.over;i++)g.act('H');expect(g.over).toBe(true);const count=g.actions.length;g.act('H');expect(g.actions.length).toBe(count);
});
