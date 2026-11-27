import { test, expect } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
test("completed appointment has full editing and additional collected charges", async ({page}) => {
  await page.goto("/");
  await page.getByLabel("Usuário", {exact:true}).fill("androidqaadmin");
  await page.getByLabel("Senha", {exact:true}).fill("QA-only-admin-439482!");
  await page.getByRole("button", {name:"Entrar",exact:true}).click();
  await expect(page.locator(".day-board")).toBeVisible();
  await page.getByLabel("Ir para data").fill("2028-06-12");
  await expect(page.locator(".schedule-cell .appointment")).toHaveCount(1);
  await page.locator(".schedule-cell .appointment").click();
  let dialog = page.getByRole("dialog");
  await dialog.getByRole("button", {name:"Corrigir atendimento concluído",exact:true}).click();
  for(const label of ["Tipo de serviço","Técnico responsável","Duração prevista","Veículo"])
    await expect(dialog.getByRole("combobox",{name:label,exact:true})).toBeEnabled();
  for(const label of ["Data","Horário de início"])
    await expect(dialog.getByRole("textbox",{name:label,exact:true})).toBeEnabled();
  await dialog.getByRole("spinbutton",{name:"Valor do atendimento (R$)",exact:true}).fill("250");
  await dialog.getByRole("textbox",{name:"O que deve ser feito",exact:true}).fill("QA revisão do atendimento completo");
  await dialog.getByRole("textbox",{name:"Serviço realizado",exact:true}).fill("Equipamento testado e revisado após conferência");
  await dialog.getByRole("textbox",{name:"Motivo da correção",exact:true}).fill("Conferência dos valores informados pelo técnico");
  await dialog.getByRole("button",{name:"Salvar alterações",exact:true}).click();
  await expect(dialog.getByText("QA revisão do atendimento completo",{exact:true})).toBeVisible();
  await dialog.getByRole("button",{name:"Valores",exact:true}).click();
  await dialog.getByRole("button",{name:"Editar",exact:true}).click();
  await dialog.getByLabel("Descrição do valor adicional",{exact:true}).fill("Material já recebido QA");
  await dialog.getByLabel("Valor adicional",{exact:true}).fill("75.50");
  await dialog.getByLabel("Valor adicional já recebido pelo técnico").check();
  await dialog.getByLabel("Motivo da correção dos valores",{exact:true}).fill("Cobrança esquecida pelo técnico no fechamento");
  await dialog.getByRole("button",{name:"Adicionar cobrança",exact:true}).click();
  await expect(dialog.locator(".charge-row").filter({hasText:"Material já recebido QA"})).toContainText("Recebido");
  await expect(dialog.getByRole("button",{name:"Editar valor",exact:true}).last()).toBeVisible();
  await expect(dialog.locator(".detail-overview")).toContainText("325,50");
  await page.screenshot({path:"../.runtime/qa/closed-correction-170.png",fullPage:true});
});
