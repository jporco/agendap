import {test,expect} from '@playwright/test';
import {setup} from './agenda118-helpers';
test.use({baseURL:'http://127.0.0.1:8021'});
test('clique direito oferece senha sem sair e confirma em diálogo do sistema',async({page},info)=>{
 await setup(page);await page.goto('/monitor');
 let calls=0;
 await page.route('**/api/profile/password/',async r=>{calls++;expect(r.request().headers()['x-agenda-monitor']).toBe('1');expect(r.request().postDataJSON()).toEqual({new_password:'New-test-12345!',confirmation:'New-test-12345!'});await r.fulfill({json:{ok:true,csrf:'qa'}});});
 const leave=page.getByRole('button',{name:'Sair',exact:true});await expect(leave).toBeVisible();
 await leave.click({button:'right'});await page.getByRole('menuitem',{name:'Alterar senha'}).click();
 await page.getByLabel('Nova senha',{exact:true}).fill('New-test-12345!');await page.getByLabel('Confirmar nova senha',{exact:true}).fill('different');
 await page.getByRole('button',{name:'Salvar senha',exact:true}).click();await expect(page.getByText('As senhas não coincidem.',{exact:true})).toBeVisible();expect(calls).toBe(0);
 await page.getByLabel('Confirmar nova senha',{exact:true}).fill('New-test-12345!');await page.screenshot({path:info.outputPath('alterar-senha.png')});
 await page.getByRole('button',{name:'Salvar senha',exact:true}).click();await expect(page.getByRole('status').filter({hasText:'Senha alterada com sucesso.'})).toBeVisible();expect(calls).toBe(1);
 await page.getByRole('button',{name:'Fechar',exact:true}).click();await expect(leave).toBeVisible();
});
