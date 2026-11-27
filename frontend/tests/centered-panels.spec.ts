import { test, expect } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
test("janelas centralizadas, compactas e sem rolagem interna redundante", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Usuário", {exact:true}).fill("androidqaadmin");
  await page.getByLabel("Senha", {exact:true}).fill("QA-only-admin-439482!");
  await page.getByRole("button", {name:"Entrar",exact:true}).click();
  await expect(page.locator(".day-board")).toBeVisible();
  await page.getByRole("button", {name:"Agendar",exact:true}).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  for (const size of [{width:1440,height:1000},{width:1366,height:768},{width:390,height:740}]) {
    await page.setViewportSize(size);
    const box = await dialog.boundingBox();
    expect(Math.abs(box!.x + box!.width/2 - size.width/2)).toBeLessThan(2);
    expect(Math.abs(box!.y + box!.height/2 - size.height/2)).toBeLessThan(2);
    expect(box!.width).toBeLessThan(size.width);
    expect(box!.height).toBeLessThan(size.height);
    expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth+1)).toBe(true);
    expect(await dialog.locator(".appointment-sections > section").evaluateAll(nodes => nodes.every(n => getComputedStyle(n).overflowY !== "auto"))).toBe(true);
    if (size.width === 1440) {
      expect(box!.height).toBeLessThan(800);
      expect(await dialog.evaluate(node => node.scrollHeight <= node.clientHeight+1)).toBe(true);
    }
    await dialog.getByRole("button", {name:"Agendar atendimento",exact:true}).scrollIntoViewIfNeeded();
    await expect(dialog.getByRole("button", {name:"Agendar atendimento",exact:true})).toBeInViewport();
    await page.screenshot({path:`../.runtime/qa/centered-schedule-${size.width}.png`});
  }
  await dialog.getByRole("button", {name:"Fechar painel",exact:true}).click();
  await page.setViewportSize({width:1440,height:1000});
  await page.getByRole("button", {name:"Serviços e veículos",exact:true}).click();
  await page.getByRole("button", {name:"Novo serviço",exact:true}).click();
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(Math.abs(box!.x+box!.width/2-720)).toBeLessThan(2);
  expect(box!.width).toBeLessThan(900);
  await page.screenshot({path:"../.runtime/qa/centered-service.png"});
});
