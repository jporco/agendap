import { test, expect } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:8021" });

test("login eye preserves typed password, toggles masking and never submits", async ({ page }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({width, height:1000});
    await page.goto("/");
    for (const theme of ["light", "dark"]) {
      await page.getByRole("button", {name:theme === "dark" ? "Tema escuro" : "Tema claro", exact:true}).click();
      const password = page.getByLabel("Senha", {exact:true});
      await expect(password).toHaveAttribute("type", "password");
      await password.fill("QA-only-admin-439482!");
      let requests = 0;
      const count = (request:any) => {if(request.url().endsWith("/api/login/") && request.method() === "POST")requests++;};
      page.on("request", count);
      const show = page.getByRole("button", {name:"Mostrar senha", exact:true});
      const eye = await show.boundingBox(), field = await password.boundingBox();
      expect(eye!.x).toBeGreaterThan(field!.x + field!.width / 2);
      expect(eye!.x + eye!.width).toBeLessThanOrEqual(field!.x + field!.width);
      await show.click();
      await expect(password).toHaveAttribute("type", "text");
      await expect(password).toHaveValue("QA-only-admin-439482!");
      const hide=page.getByRole("button", {name:"Ocultar senha", exact:true});
      await expect(hide).toHaveAttribute("aria-pressed", "true");
      await hide.click();
      await expect(password).toHaveAttribute("type", "password");
      await expect(password).toHaveValue("QA-only-admin-439482!");
      expect(requests).toBe(0);
      page.off("request", count);
    }
  }
});

test("user and mail passwords have eyes; report settings no longer send legacy counter", async ({page}) => {
  await page.goto("/");
  await page.getByLabel("Usuário", {exact:true}).fill("androidqaadmin");
  await page.getByLabel("Senha", {exact:true}).fill("QA-only-admin-439482!");
  await page.getByRole("button", {name:"Entrar", exact:true}).click();
  await expect(page.locator(".day-board")).toBeVisible();
  await page.getByRole("button", {name:"Usuários e permissões", exact:true}).click();
  await page.getByRole("button", {name:"Novo usuário", exact:true}).click();
  const panel=page.getByRole("dialog"), password=panel.getByLabel("Senha", {exact:true});
  await password.fill("QA-not-saved-439482!");
  await panel.getByRole("button", {name:"Mostrar senha", exact:true}).click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveValue("QA-not-saved-439482!");
  await panel.getByRole("button", {name:"Fechar painel", exact:true}).click();
  await page.getByRole("button", {name:"Configurações", exact:true}).click();
  const company=await (await page.request.get("/api/settings/")).json();
  await page.getByRole("button", {name:"E-mails", exact:true}).click();
  const appPassword=page.getByLabel("Senha de app (16 caracteres)", {exact:true});
  await appPassword.fill("QA-not-saved");
  await page.getByRole("button", {name:"Mostrar senha", exact:true}).click();
  await expect(appPassword).toHaveAttribute("type", "text");
  await page.getByRole("button", {name:"Ordens de Serviço", exact:true}).last().click();
  await expect(page.getByLabel("Próximo número de relatório")).toHaveCount(0);
  let saved=false;
  await page.route("**/api/settings/", async route => {
    if(route.request().method()!=="PATCH")return route.continue();
    expect(route.request().postDataJSON()).not.toHaveProperty("next_report_number");
    saved=true;
    await route.fulfill({json:company});
  });
  await page.locator(".settings-form").getByRole("button", {name:"Salvar", exact:true}).click();
  await expect(page.getByText("Configurações salvas.", {exact:true})).toBeVisible();
  expect(saved).toBe(true);
});
