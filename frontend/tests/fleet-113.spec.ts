import {test,expect,type Page} from '@playwright/test';
import {matchingPermissions} from '../src/permissionSearch';
test.use({baseURL:'http://127.0.0.1:8021'});
const out='../.runtime/fleet-113-20261028';
async function login(page:Page,capabilities:Record<string,boolean>={}) {
 await page.route('**/api/dispatch-notices/',r=>r.fulfill({json:[]}));
 await page.route('**/api/team-messages/alerts/',r=>r.fulfill({json:{results:[],has_more:false}}));
 await page.route('**/api/bootstrap/',async r=>{const data=await(await r.fetch()).json();data.user.capabilities={...data.user.capabilities,...capabilities};await r.fulfill({json:data});});
 await page.goto('/');await page.getByLabel('Usuário',{exact:true}).fill('androidqaadmin');await page.getByLabel('Senha',{exact:true}).fill('QA-only-admin-439482!');await page.getByRole('button',{name:'Entrar',exact:true}).click();await expect(page.locator('.day-board')).toBeVisible();const menu=page.getByRole('button',{name:'Abrir menu',exact:true});if(await menu.isVisible())await menu.click();
}
test('busca por permissões ignora acentos e combina termos',()=>{
 const p={a:'Frota: visualizar problemas e confirmar ciência',b:'Frota: resolver problemas',c:'Consultar a aba Sistema antigo'};
 expect(matchingPermissions(p,'frota CIENCIA').map(([key])=>key)).toEqual(['a']);expect(matchingPermissions(p,'sistema antigo')).toHaveLength(1);expect(matchingPermissions(p,'inexistente')).toHaveLength(0);
});
for(const theme of ['light','dark']) test(`avaria exige ação explícita e resolve na mesma seção ${theme}`,async({page})=>{
 let read=false,resolved=false;
 const row={id:999913,vehicle_name:'Montana QA',plate:'QA113',actor:'Técnico QA',occurred_at:new Date().toISOString(),problems:['Vidros']};
 await page.route(/\/api\/fleet\/problem-alerts\/(?:\?summary=1)?$/,r=>r.fulfill({json:{unread:read?0:1,results:read?[]:[row]}}));
 await page.route('**/api/fleet/problem-alerts/999913/',r=>{if(r.request().method()==='POST'){expect(r.request().postDataJSON()).toEqual({action:'acknowledge'});read=true;return r.fulfill({json:{seen:true}});}return r.fulfill({json:{...row,issues:[{id:999914,description:'Vidro com problema',state:resolved?'resolved':'pending',version:1}],inspection:{kind:'pickup',created_at:row.occurred_at,actor:row.actor,odometer:12345,fuel:'half',answers:{glass:false,brakes:true},items:{glass:'Vidros',brakes:'Freios'},notes:'Trinca no para-brisa',photos:[]}}});});
 await page.route('**/api/fleet/issues/999914/',r=>{expect(r.request().postDataJSON()).toMatchObject({state:'resolved',resolution:'Vidro substituído e conferido'});resolved=true;read=true;return r.fulfill({json:{id:999914,version:2}});});
 await login(page,{fleet_view_issues:true,fleet_resolve_issues:true});await page.evaluate(t=>localStorage.setItem('agenda-theme',t),theme);await page.reload();await page.locator('.sidebar').getByRole('button',{name:/^Frota/}).click();const badge=page.locator('.fleet-alert-count');await expect(badge).toHaveText('1');
 await page.getByRole('button',{name:/Montana QA.*QA113/}).click();const dialog=page.getByRole('dialog');await expect(dialog).toContainText('Trinca no para-brisa');expect(read).toBe(false);await dialog.getByRole('button',{name:'Fechar painel',exact:true}).click();await expect(badge).toHaveText('1');
 await page.getByRole('button',{name:/Montana QA.*QA113/}).click();await page.screenshot({path:`${out}/alert-${theme}.png`});await dialog.getByRole('button',{name:'Resolver problema',exact:true}).click();await dialog.getByRole('button',{name:'Resolver',exact:true}).click();await expect(dialog.getByLabel('Resolução da avaria')).toBeVisible();expect(read).toBe(false);await dialog.getByLabel('Resolução da avaria').fill('Vidro substituído e conferido');await dialog.getByRole('button',{name:'Concluir',exact:true}).click();await expect(badge).toHaveCount(0);expect(resolved).toBe(true);await expect(page.getByRole('button',{name:'Veículos',exact:true})).toHaveClass(/active/);
});
test('consulta permite ciência sem mostrar botão de resolução',async({page})=>{
 let read=false;const row={id:999915,vehicle_name:'Carro consulta QA',plate:'QA115',actor:'Técnico QA',occurred_at:new Date().toISOString(),problems:['Óleo']};
 await page.route(/\/api\/fleet\/problem-alerts\/(?:\?summary=1)?$/,r=>r.fulfill({json:{unread:read?0:1,results:read?[]:[row]}}));
 await page.route('**/api/fleet/problem-alerts/999915/',r=>{if(r.request().method()==='POST'){read=true;return r.fulfill({json:{seen:true}});}return r.fulfill({json:{...row,issues:[{id:1,version:1,state:'pending',description:'Óleo baixo'}]}});});
 await login(page,{fleet_view_issues:true,fleet_resolve_issues:false});await page.locator('.sidebar').getByRole('button',{name:/^Frota/}).click();await page.getByRole('button',{name:/Carro consulta QA/}).click();await expect(page.getByRole('button',{name:/Resolver problema/})).toHaveCount(0);expect(read).toBe(false);await page.getByRole('button',{name:'Ciente',exact:true}).click();await expect(page.locator('.fleet-alert-count')).toHaveCount(0);expect(read).toBe(true);
});
test('filtro de permissões preserva seleção no usuário e está disponível no perfil',async({page})=>{
 await login(page);await page.locator('.sidebar').getByRole('button',{name:'Usuários e permissões',exact:true}).click();await page.getByRole('button',{name:'Novo usuário',exact:true}).click();const dialog=page.getByRole('dialog'),search=dialog.getByLabel('Pesquisar permissões');await search.fill('sistema antigo');await expect(dialog.locator('.permission-row')).toHaveCount(1);const toggle=dialog.getByRole('switch');await expect(toggle).not.toBeChecked();await toggle.check();await search.fill('FROTA ciencia');await expect(dialog.locator('.permission-row')).toHaveCount(1);await search.fill('sistema antigo');await expect(toggle).toBeChecked();await page.screenshot({path:`${out}/permissions-search.png`});await dialog.getByRole('button',{name:'Fechar painel',exact:true}).click();await page.getByRole('tab',{name:'Perfis de permissões',exact:true}).click();await page.getByRole('button',{name:'Novo perfil',exact:true}).click();await page.getByRole('dialog').getByLabel('Pesquisar permissões').fill('sistema antigo');await expect(page.getByRole('dialog').locator('fieldset label')).toHaveCount(1);
});
test('sem acesso ao sistema antigo a aba some e seus metadados não são consultados',async({page})=>{
 let requests=0;await page.route('**/api/legacy-orders/**',r=>{requests++;return r.fulfill({json:{}});});await login(page,{view_legacy_orders:false});await page.locator('.sidebar').getByRole('button',{name:'Ordens de Serviço',exact:true}).click();await expect(page.getByRole('tab',{name:'Operação',exact:true})).toBeVisible();await expect(page.getByRole('tab',{name:/Sistema antigo/})).toHaveCount(0);expect(requests).toBe(0);
});
