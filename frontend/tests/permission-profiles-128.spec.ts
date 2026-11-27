import {test,expect,type Page} from '@playwright/test';
import {setup} from './agenda118-helpers';
test.use({baseURL:'http://127.0.0.1:8021'});
async function fixture(page:Page){
 const {boot}=await setup(page);const permissions=Object.fromEntries(Object.keys(boot.permissions).map(k=>[k,k==='view_team'||k==='mobile_view_clients']));
 const profiles=[{id:910128,name:'Consulta QA A',role:'attendant',permissions,active:true,version:4},{id:911128,name:'Consulta QA B',role:'attendant',permissions:{...permissions,create_appointments:true},active:true,version:2},{id:912128,name:'Antigo QA',role:'admin',permissions,active:false,version:2}];
 const users=[...profiles.slice(0,2).map((p,i)=>({...boot.user,id:990128+i,username:`profileqa${i}`,first_name:`Pessoa QA ${i}`,name:`Pessoa QA ${i}`,role:p.role,permission_profile:p.id,is_superuser:false,permission_overrides:{...p.permissions},organizational_groups:[],group_names:[],group_keys:[]})),{...boot.user,id:990130,username:'customqa',first_name:'Pessoa sem perfil QA',name:'Pessoa sem perfil QA',role:'admin',permission_profile:null,is_superuser:false,organizational_groups:[],group_names:[],group_keys:[]}];
 await page.route('**/api/users/',r=>r.fulfill({json:users}));
 await page.route('**/api/permission-profiles/?**',r=>r.fulfill({json:profiles}));
 let sent:any=null;await page.route(`**/api/permission-profiles/${profiles[0].id}/`,r=>{sent=r.request().postDataJSON();return r.fulfill({json:{...profiles[0],...sent,version:5}});});
 await page.getByRole('button',{name:'Abrir menu',exact:true}).click();await page.getByRole('button',{name:'Usuários e permissões',exact:true}).click();
 return {profiles,users,labels:boot.permissions,getSent:()=>sent};
}
test('perfil é filtrado pelo vínculo cadastrado, sem confundir duas contas do mesmo tipo antigo',async({page})=>{
 const f=await fixture(page);const filter=page.locator('.user-filters').getByLabel('Perfil de permissões',{exact:true}),rows=page.locator('.table-surface tbody tr');
 await expect(filter).toContainText('Consulta QA A');await expect(filter).not.toContainText('Atendente');
 await filter.selectOption(`profile:${f.profiles[0].id}`);await expect(rows).toHaveCount(1);await expect(rows).toContainText('Pessoa QA 0');
 await filter.selectOption(`profile:${f.profiles[1].id}`);await expect(rows).toHaveCount(1);await expect(rows).toContainText('Pessoa QA 1');
 await filter.selectOption('custom');await expect(rows).toHaveCount(1);await expect(rows).toContainText('Permissões personalizadas');await expect(rows).not.toContainText('Administrador');
 await page.getByRole('button',{name:'Remover filtros',exact:true}).click();await expect(rows).toHaveCount(3);
});
test('editar perfil conserva a matriz e a compatibilidade sem seletor de tipo; criação e seleção continuam disponíveis',async({page},info)=>{
 const f=await fixture(page);await page.getByRole('tab',{name:'Perfis de permissões',exact:true}).click();
 await expect(page.getByRole('columnheader',{name:'Tipo de acesso',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:`Editar perfil ${f.profiles[0].name}`,exact:true}).click();const dialog=page.getByRole('dialog');
 await expect(dialog.getByLabel('Tipo de acesso',{exact:true})).toHaveCount(0);
 for(const [key,value] of Object.entries(f.profiles[0].permissions))await expect(dialog.getByRole('checkbox',{name:f.labels[key],exact:true})).toBeChecked({checked:value});
 for(const theme of ['light','dark']) {await page.evaluate(t=>document.documentElement.setAttribute('data-theme',t),theme);await page.screenshot({path:info.outputPath(`profile-${theme}.png`)});} 
 await dialog.getByRole('button',{name:'Salvar perfil',exact:true}).click();await expect.poll(f.getSent).not.toBeNull();expect(f.getSent().permissions).toEqual(f.profiles[0].permissions);expect(f.getSent().role).toBe('attendant');expect(f.getSent().version).toBe(4);
 await page.getByRole('button',{name:'Novo perfil',exact:true}).click();await expect(dialog.getByLabel('Nome do perfil',{exact:true})).toBeVisible();await expect(dialog.getByRole('combobox',{name:'Tipo de acesso',exact:true})).toHaveCount(0);await dialog.getByRole('button',{name:'Cancelar',exact:true}).click();
 await page.getByRole('tab',{name:'Usuários e permissões',exact:true}).click();await page.getByRole('button',{name:'Editar Pessoa QA 0',exact:true}).click();
 const picker=dialog.getByRole('combobox',{name:'Perfil de permissões',exact:true});await expect(picker).toHaveValue('910128');await picker.selectOption('911128');await expect(dialog.locator('.permission-row').filter({has:page.getByText(f.labels.create_appointments,{exact:true})}).getByRole('switch')).toBeChecked();
});
