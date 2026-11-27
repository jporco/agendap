import { test, expect } from "@playwright/test";
test.use({baseURL:"http://127.0.0.1:8021"});
test("favorito do catálogo sobe sem busca e pesquisa mantém a ordem normal",async({page},info)=>{
  await page.route("**/api/dispatch-notices/",r=>r.fulfill({json:[]}));
  await page.route("**/api/team-messages/alerts/",r=>r.fulfill({json:{results:[],has_more:false}}));
  await page.goto("/");await page.getByLabel("Usuário",{exact:true}).fill("qa115-admin");await page.getByLabel("Senha",{exact:true}).fill("QA-only-115-83927!");await page.getByRole("button",{name:"Entrar",exact:true}).click();
  await expect(page.getByRole("button",{name:"Agendar",exact:true})).toBeVisible();
  const open=page.getByRole("button",{name:"Abrir menu",exact:true});if(await open.isVisible())await open.click();
  await page.locator(".sidebar").getByRole("button",{name:"Serviços",exact:true}).click();await page.getByRole("button",{name:"Valores gerais",exact:true}).click();
  const area=page.getByRole("region",{name:"Consulta de valores"}),search=area.getByLabel("Pesquisar valores"),rows=area.locator("tbody tr"),name="Catálogo QA115 item 040";
  await search.fill("QA115 item 040");await expect(rows).toHaveCount(1);
  const undo=rows.getByRole("button",{name:`Retirar favorito de ${name}`,exact:true});if(await undo.count())await undo.click();
  await rows.getByRole("button",{name:`Favoritar ${name}`,exact:true}).click();await expect(rows.getByRole("button",{name:`Retirar favorito de ${name}`,exact:true})).toBeEnabled();
  await search.fill("");await expect(rows.first()).toContainText(name);
  await search.fill("QA115 item");await expect(rows.first()).toContainText("Catálogo QA115 item 000");await expect(rows).toHaveCount(30);
  await page.screenshot({path:info.outputPath("normal-search.png")});
  await search.fill("QA115 item 040");await expect(rows).toHaveCount(1);await rows.getByRole("button",{name:`Retirar favorito de ${name}`,exact:true}).click();
  await expect(rows.getByRole("button",{name:`Favoritar ${name}`,exact:true})).toBeEnabled();
});
