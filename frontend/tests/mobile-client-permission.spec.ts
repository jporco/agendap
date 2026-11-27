import { test, expect } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
test("permissão de consultar clientes no APK pode ser ligada e desligada no próprio usuário", async ({page}) => {
  await page.goto("/");
  await page.getByLabel("Usuário",{exact:true}).fill("androidqaadmin");
  await page.getByLabel("Senha",{exact:true}).fill("QA-only-admin-439482!");
  await page.getByRole("button",{name:"Entrar",exact:true}).click();
  await expect(page.getByRole("button",{name:"Agendar",exact:true})).toBeVisible();
  const menu=page.getByRole("button",{name:"Abrir menu",exact:true});if(await menu.isVisible())await menu.click();
  const session=await(await page.request.get("/api/session/")).json();
  const before=await(await page.request.get(`/api/users/${session.user.id}/`)).json();
  const headers={"X-CSRFToken":session.csrf};
  try{
    await page.locator(".sidebar").getByRole("button",{name:"Usuários e permissões",exact:true}).click();
    for(const enabled of [true,false]){
      await page.getByRole("button",{name:`Editar ${before.name}`,exact:true}).click();
      const panel=page.getByRole("dialog");
      if(!before.first_name)await panel.getByRole("textbox",{name:"Nome",exact:true}).fill(before.username);
      const option=panel.getByRole("switch",{name:/Consultar clientes pelo aplicativo/});
      await expect(option).toBeEnabled();await option.setChecked(enabled);
      const saved=page.waitForResponse(r=>r.url().endsWith(`/api/users/${before.id}/`)&&r.request().method()==="PATCH");
      await panel.getByRole("button",{name:"Salvar",exact:true}).click();
      expect((await saved).status()).toBe(200);await expect(panel).toHaveCount(0);
      const after=await(await page.request.get(`/api/users/${before.id}/`)).json();
      expect(after.capabilities.mobile_view_clients).toBe(enabled);
      expect(after.role).toBe(before.role);
      expect(after.capabilities.view_team).toBe(before.capabilities.view_team);
    }
  }finally{
    const r=await page.request.patch(`/api/users/${before.id}/`,{headers,data:{permission_overrides:before.permission_overrides,first_name:before.first_name}});expect(r.status()).toBe(200);
  }
});
