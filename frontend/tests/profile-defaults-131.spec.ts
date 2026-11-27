import {test,expect,type Page} from '@playwright/test';
import {setup} from './agenda118-helpers';
test.use({baseURL:'http://127.0.0.1:8021'});
async function fixture(page:Page){
 const {boot}=await setup(page);const permissions=Object.fromEntries(Object.keys(boot.permissions).map(k=>[k,k==='view_team']));
 const groups=[{id:910131,name:'Consulta QA',key:'group:910131',active:true,members:[],count:0,version:1},{id:911131,name:'Campo QA',key:'group:911131',active:true,members:[],count:0,version:1}];
 let profiles=[{id:900131,name:'Consulta padrão QA',role:'attendant',permissions,account_defaults:{read_only:true,is_technician:false,is_extra_technician:false,is_active:true,mobile_available:false},organizational_groups:[910131],version:1,active:true},{id:901131,name:'Campo padrão QA',role:'technician',permissions:{...permissions,execute_appointments:true},account_defaults:{read_only:false,is_technician:true,is_extra_technician:false,is_active:true,mobile_available:true},organizational_groups:[911131],version:1,active:true}];
 let savedProfile:any=null,savedUser:any=null;
 await page.route('**/api/user-groups/?**',r=>r.fulfill({json:groups}));
 await page.route('**/api/permission-profiles/?**',r=>r.fulfill({json:profiles}));
 await page.route('**/api/permission-profiles/900131/',r=>{savedProfile=r.request().postDataJSON();profiles=[{...profiles[0],...savedProfile,version:2},profiles[1]];return r.fulfill({json:profiles[0]});});
 await page.route('**/api/users/',r=>{if(r.request().method()==='POST'){savedUser=r.request().postDataJSON();return r.fulfill({status:201,json:{id:990131,...savedUser}});}return r.fulfill({json:[]});});
 await page.getByRole('button',{name:'Abrir menu',exact:true}).click();await page.getByRole('button',{name:'Usuários e permissões',exact:true}).click();
 return {groups,profiles,getProfile:()=>savedProfile,getUser:()=>savedUser,removeGroup:()=>{groups[0].active=false;profiles[0].organizational_groups=[];profiles[0].version++;}};
}
test('perfil guarda padrões, preenche grupos e opções no usuário e permite ajustes individuais',async({page},info)=>{
 const f=await fixture(page);await page.getByRole('tab',{name:'Perfis de permissões',exact:true}).click();await page.getByRole('button',{name:'Editar perfil Consulta padrão QA',exact:true}).click();let dialog=page.getByRole('dialog');
 await expect(dialog.getByRole('group',{name:'Grupos padrão',exact:true}).getByLabel('Consulta QA',{exact:true})).toBeChecked();await expect(dialog.getByRole('checkbox',{name:/^Somente visualização/})).toBeChecked();
 await dialog.getByLabel('Disponível para operar pelo aplicativo Android',{exact:true}).check();
 for(const theme of ['light','dark']){await page.evaluate(t=>document.documentElement.setAttribute('data-theme',t),theme);await dialog.locator('.user-account-settings').scrollIntoViewIfNeeded();await page.screenshot({path:info.outputPath(`defaults-${theme}.png`)});}
 await dialog.getByRole('button',{name:'Salvar perfil',exact:true}).click();await expect.poll(f.getProfile).not.toBeNull();expect(f.getProfile().organizational_groups).toEqual([910131]);expect(f.getProfile().account_defaults).toMatchObject({read_only:true,is_technician:false,mobile_available:true});
 await page.getByRole('tab',{name:'Usuários e permissões',exact:true}).click();await page.getByRole('button',{name:'Novo usuário',exact:true}).click();dialog=page.getByRole('dialog');
 await dialog.getByRole('combobox',{name:'Perfil de permissões',exact:true}).selectOption('900131');await expect(dialog.getByRole('checkbox',{name:/^Somente visualização/})).toBeChecked();await expect(dialog.getByLabel('Recebe atendimentos como técnico',{exact:true})).not.toBeChecked();await expect(dialog.getByLabel('Consulta QA',{exact:true})).toBeChecked();await expect(dialog.getByLabel('Campo QA',{exact:true})).not.toBeChecked();
 await dialog.getByRole('combobox',{name:'Perfil de permissões',exact:true}).selectOption('901131');await expect(dialog.getByRole('checkbox',{name:/^Somente visualização/})).not.toBeChecked();await expect(dialog.getByLabel('Campo QA',{exact:true})).toBeChecked();await expect(dialog.getByLabel('Consulta QA',{exact:true})).not.toBeChecked();
 await dialog.getByRole('combobox',{name:'Perfil de permissões',exact:true}).selectOption('900131');await dialog.getByRole('checkbox',{name:/^Somente visualização/}).uncheck();await dialog.getByLabel('Campo QA',{exact:true}).check();
 await dialog.getByRole('textbox',{name:'Nome',exact:true}).fill('Novo QA');await dialog.getByRole('textbox',{name:'Usuário de acesso',exact:true}).fill('newprofileqa');await dialog.getByLabel('Senha',{exact:true}).fill('QA-only-user-847926!');
 await dialog.getByRole('button',{name:'Salvar',exact:true}).click();await expect.poll(f.getUser).not.toBeNull();expect(f.getUser().read_only).toBe(false);expect(f.getUser().organizational_groups).toEqual([910131,911131]);
});
test('grupo removido deixa o perfil sem seleção e impede salvar sem apagar o preenchimento',async({page},info)=>{
 const f=await fixture(page);f.removeGroup();await page.reload();await page.getByRole('button',{name:'Usuários e permissões',exact:true}).click();await page.getByRole('button',{name:'Novo usuário',exact:true}).click();const dialog=page.getByRole('dialog');
 await dialog.getByRole('combobox',{name:'Perfil de permissões',exact:true}).selectOption('900131');await expect(dialog.locator('.user-group-grid input:checked')).toHaveCount(0);
 await dialog.getByRole('textbox',{name:'Nome',exact:true}).fill('Preservar nome QA');await dialog.getByRole('textbox',{name:'Usuário de acesso',exact:true}).fill('missinggroupqa');await dialog.getByLabel('Senha',{exact:true}).fill('QA-only-user-847926!');await dialog.getByRole('button',{name:'Salvar',exact:true}).click();expect(f.getUser()).toBeNull();await expect(dialog.getByText('Selecione ao menos um grupo ativo para o usuário.',{exact:true})).toBeVisible();await expect(dialog.getByRole('textbox',{name:'Nome',exact:true})).toHaveValue('Preservar nome QA');
 await page.setViewportSize({width:390,height:844});await dialog.locator('.user-account-settings').scrollIntoViewIfNeeded();await page.screenshot({path:info.outputPath('missing-group-narrow.png')});
 await dialog.getByLabel('Campo QA',{exact:true}).check();await dialog.getByRole('button',{name:'Salvar',exact:true}).click();await expect.poll(f.getUser).not.toBeNull();expect(f.getUser().organizational_groups).toEqual([911131]);
});
