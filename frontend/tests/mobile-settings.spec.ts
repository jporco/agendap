import { test, expect } from '@playwright/test';

// This suite is deliberately pinned to the isolated Android QA server.
test.use({ baseURL: 'http://127.0.0.1:8021' });
test('Android rules save through the web settings screen', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await page.getByLabel('Usuário', { exact: true }).fill('androidqaadmin');
  await page.getByLabel('Senha', { exact: true }).fill('QA-only-admin-439482!');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.getByRole('button', { name: 'Configurações', exact: true }).click();
  await page.getByRole('button', { name: 'Aplicativo e conclusão', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Aplicativo Android e encerramento' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Acesso do APK' })).toBeVisible();
  await expect(page.getByLabel('Endereço do servidor')).not.toHaveValue('');
  await expect(page.getByLabel('Permitir seleção e solicitação de veículos no aplicativo')).toBeChecked();
  await expect(page.getByLabel('Não permitir realizar atendimentos de dias seguintes')).toBeChecked();
  await page.getByLabel('Permitir seleção e solicitação de veículos no aplicativo').uncheck();
  await page.getByLabel('Quantidade mínima de fotos').fill('2');
  await page.getByLabel('Intervalo do GPS durante atendimento (segundos)').fill('180');
  await page.getByRole('button', { name: 'Adicionar verificação', exact: true }).click();
  await page.getByLabel('Verificação 2', { exact: true }).fill('Conferir cabos antes de sair');
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect.poll(async () => (await (await page.request.get('/api/settings/')).json()).minimum_photos).toBe(2);
  await expect.poll(async () => (await (await page.request.get('/api/settings/')).json()).mobile_allow_vehicle_selection).toBe(false);
  await page.reload();
  await page.getByRole('button', { name: 'Configurações', exact: true }).click();
  await page.getByRole('button', { name: 'Aplicativo e conclusão', exact: true }).click();
  await expect(page.getByLabel('Quantidade mínima de fotos')).toHaveValue('2');
  await page.screenshot({ path: '../.runtime/android-tools/web-mobile-settings.png', fullPage: true });
  expect(errors).toEqual([]);
  // Restore fixture policy so Android integration tests retain their contract.
  const session = await (await page.request.get('/api/session/')).json();
  await page.request.patch('/api/settings/', {headers:{'X-CSRFToken': session.csrf}, data:{mobile_allow_vehicle_selection:true,minimum_photos:1,gps_interval_seconds:120,completion_checklist:[{id:'tested',label:'Equipamento testado',required:true}]}});
});
