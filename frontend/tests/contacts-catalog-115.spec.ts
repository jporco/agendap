import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
test.use({ baseURL: "http://127.0.0.1:8021" });
const fixtures = JSON.parse(
  fs.readFileSync(
    "../.runtime/contacts-catalog-115-20261029/qa-fixtures.json",
    "utf8",
  ),
);
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJ1sAAAAASUVORK5CYII=";
async function login(
  page: Page,
  username = "androidqaadmin",
  password = "QA-only-admin-439482!",
) {
  await page.route("**/api/dispatch-notices/", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/team-messages/alerts/", (r) =>
    r.fulfill({ json: { results: [], has_more: false } }),
  );
  await page.goto("/?date=2026-10-30&view=day");
  await page.getByLabel("Usuário", { exact: true }).fill(username);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Agendar", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Auto · 7s").uncheck();
}
async function menu(page: Page, name: string) {
  const open = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await open.isVisible()) await open.click();
  await page
    .locator(".sidebar")
    .getByRole("button", { name, exact: true })
    .click();
}
async function image(
  page: Page,
  zone: ReturnType<Page["locator"]>,
  kind = "drop",
) {
  const data = await page.evaluateHandle(
    ({ value, kind }) => {
      const raw = atob(value),
        bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0)),
        transfer = new DataTransfer();
      transfer.items.add(
        new File([bytes], `referencia-${kind}.png`, { type: "image/png" }),
      );
      return transfer;
    },
    { value: png, kind },
  );
  if (kind === "drop") await zone.dispatchEvent("drop", { dataTransfer: data });
  else
    await zone.evaluate((node, value) => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File(
          [Uint8Array.from(atob(value), (c) => c.charCodeAt(0))],
          "colada-qa.png",
          { type: "image/png" },
        ),
      );
      node.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: transfer,
          bubbles: true,
          cancelable: true,
        }),
      );
    }, png);
}
test("catálogo consulta todos os itens e preserva a nota ao retirar favorito", async ({
  page,
}, info) => {
  await login(page);
  await menu(page, "Serviços");
  await page
    .getByRole("button", { name: "Valores gerais", exact: true })
    .click();
  const area = page.getByRole("region", { name: "Consulta de valores" });
  await area.getByLabel("Pesquisar valores").fill("QA115 item 000");
  const row = area.locator("tbody tr");
  await expect(row).toHaveCount(1);
  if (await row.getByRole("button", { name: /Retirar favorito/ }).count())
    await row.getByRole("button", { name: /Retirar favorito/ }).click();
  await row.getByRole("button", { name: /^Favoritar / }).click();
  await expect(
    row.getByRole("button", { name: /Retirar favorito/ }),
  ).toBeEnabled();
  await row.getByRole("button", { name: "Minha nota", exact: true }).click();
  const note = page.getByRole("dialog");
  await note
    .getByRole("textbox")
    .fill("Nota particular QA115 · verificar rack");
  await note.getByRole("button", { name: "Salvar nota", exact: true }).click();
  await expect(note).toHaveCount(0);
  await expect(row.locator(".price-personal-note")).toContainText(
    "verificar rack",
  );
  await row.getByRole("button", { name: /Retirar favorito/ }).click();
  await expect(row.getByRole("button", { name: /^Favoritar / })).toBeEnabled();
  await expect(row.locator(".price-personal-note")).toContainText(
    "verificar rack",
  );
  await area.getByLabel("Pesquisar valores").fill("particular verificar rack");
  await expect(row).toHaveCount(1);
  await area.getByLabel("Pesquisar valores").fill("QA115 item");
  await expect(row).toHaveCount(30);
  await page.screenshot({ path: info.outputPath("catalogue-dark.png") });
  await page.setViewportSize({ width: 550, height: 850 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(550);
  await page.screenshot({ path: info.outputPath("catalogue-narrow.png") });
});
test("contato limitado usa campos locais sem expor edição de identidade", async ({
  page,
}, info) => {
  await login(page, "qa115-contact", "QA-only-115-83927!");
  await menu(page, "Clientes e contratos");
  await page.getByPlaceholder(/Buscar empresa/).fill("QA115");
  await page
    .getByRole("button", {
      name: "Abrir Cliente QA115 · consulta",
      exact: true,
    })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Atualizar dados do cliente",
    exact: true,
  });
  await expect(dialog.getByLabel("Pessoa de contato")).toBeVisible();
  expect(await dialog.getByLabel("CPF / CNPJ").count()).toBe(0);
  await dialog.getByLabel("Pessoa de contato").fill("Consulta web QA115");
  await page.screenshot({ path: info.outputPath("client-contact.png") });
  await dialog
    .getByRole("button", { name: "Salvar contatos", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  expect(
    (
      await (
        await page.request.get(`/api/clients/${fixtures.client}/contact/`)
      ).json()
    ).contact,
  ).toBe("Consulta web QA115");
});
test("integração mostra estado e contagem sem importação em massa", async ({
  page,
}, info) => {
  await login(page);
  await menu(page, "Configurações");
  await page
    .getByRole("button", { name: "Clientes da loja", exact: true })
    .click();
  await expect(
    page.getByText("Cadastro da loja", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Importar todos os clientes",
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    page.getByPlaceholder("Digite ao menos 2 caracteres…"),
  ).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("integration-status.png") });
});
test("agendamento só anexa referência; arrastar e colar preservam rascunho", async ({
  page,
}) => {
  await login(page);
  await page.getByRole("button", { name: "Agendar", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "Novo atendimento",
    exact: true,
  });
  await dialog
    .getByLabel("O que deve ser feito")
    .fill("Descrição preservada ao selecionar arquivos");
  await expect(dialog.getByLabel("Tipo da foto", { exact: true })).toHaveCount(
    0,
  );
  await expect(
    dialog.getByRole("button", { name: "Usar câmera", exact: true }),
  ).toHaveCount(0);
  await image(page, dialog.locator(".photo-drop"));
  await expect(dialog.locator(".pending-file")).toHaveCount(1);
  await image(page, dialog.locator(".photo-drop"), "paste");
  await expect(dialog.locator(".pending-file")).toHaveCount(2);
  await dialog.locator("input[type=file]").setInputFiles([]);
  await expect(dialog.getByLabel("O que deve ser feito")).toHaveValue(
    "Descrição preservada ao selecionar arquivos",
  );
  await dialog
    .getByRole("button", { name: "Minimizar agendamento", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Restaurar agendamento", exact: true })
    .click();
  await expect(dialog.locator(".pending-file")).toHaveCount(2);
});
test("anexos de referência e fotos de execução têm contextos separados", async ({
  page,
}, info) => {
  await login(page);
  const id = fixtures.jobs.find((j: any) => j.kind === "upload").id;
  const item = await (
    await page.request.get(`/api/appointments/${id}/`)
  ).json();
  await page
    .getByRole("button", {
      name: `Abrir atendimento #${item.identifier}: ${item.client_name}`,
      exact: true,
    })
    .first()
    .click();
  let dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /^Anexos \(/ }).click();
  await expect(dialog.getByLabel("Tipo da foto", { exact: true })).toHaveCount(
    0,
  );
  await expect(dialog).toContainText("referência");
  await expect(
    dialog.getByRole("button", { name: "Usar câmera", exact: true }),
  ).toHaveCount(0);
  const added = page.waitForRequest(
    (r) =>
      r.method() === "POST" &&
      r.url().endsWith(`/appointments/${id}/attachments/`),
  );
  await image(page, dialog.locator(".photo-drop"));
  await dialog
    .getByRole("button", { name: "Enviar anexos selecionados", exact: true })
    .click();
  expect((await added).postData()).toContain("reference");
  await dialog
    .getByRole("button", { name: "Atendimento", exact: true })
    .click();
  await dialog
    .getByRole("button", { name: "Fechar atendimento", exact: true })
    .click();
  dialog = page.getByRole("dialog", { name: /Fechar atendimento/ });
  await expect(dialog.getByLabel("Tipo da foto da execução")).toHaveValue(
    "during",
  );
  await dialog.getByLabel("Tipo da foto da execução").selectOption("before");
  await image(page, dialog.locator(".photo-drop"));
  await expect(
    dialog.getByRole("button", { name: "Fechar atendimento", exact: true }),
  ).toBeDisabled();
  await page.screenshot({ path: info.outputPath("execution-photos.png") });
});
test("arrastar permite mudar técnico e horário sem perder duração nem equipe", async ({
  page,
}, info) => {
  await login(page);
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const techs = boot.directory
    .filter((t: any) => t.is_technician && !t.is_extra_technician)
    .slice(0, 3);
  const original = await (
    await page.request.get(`/api/appointments/${fixtures.jobs[1].id}/`)
  ).json();
  const job = {
    ...original,
    id: 999115,
    identifier: "MOVE115",
    technician: techs[0].id,
    technician_name: techs[0].name,
    partner_ids: [techs[1].id],
    partner_names: [techs[1].name],
    starts_at: "2026-10-30T09:00:00-03:00",
    ends_at: "2026-10-30T10:30:00-03:00",
  };
  await page.route("**/api/bootstrap/", (r) =>
    r.fulfill({ json: { ...boot, directory: techs } }),
  );
  await page.route("**/api/appointments/?**", (r) =>
    r.fulfill({ json: [job] }),
  );
  let body: any;
  await page.route("**/api/appointments/999115/", (r) => {
    body = r.request().postDataJSON();
    return r.fulfill({ json: { ...job, ...body } });
  });
  await page.reload();
  await expect(page.locator(".day-board")).toBeVisible();
  const card = page
    .locator(".appointment")
    .filter({
      has: page.getByRole("button", {
        name: `Abrir atendimento #MOVE115: ${job.client_name}`,
        exact: true,
      }),
    })
    .first();
  const dest = page
    .locator(".schedule-cell")
    .filter({
      has: page
        .locator(".schedule-slot-head > span")
        .getByText("16:00", { exact: true }),
    })
    .first();
  await card.dragTo(dest);
  const dialog = page.getByRole("dialog", {
    name: "Confirmar reagendamento",
    exact: true,
  });
  await dialog
    .getByLabel("Técnico de destino")
    .selectOption(String(techs[1].id));
  await dialog
    .getByRole("button", { name: "Personalizar horário", exact: true })
    .click();
  await dialog.locator("input[type=datetime-local]").fill("2026-10-31T10:15");
  await page.screenshot({ path: info.outputPath("reschedule-tech.png") });
  await dialog
    .getByRole("button", { name: "Confirmar reagendamento", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  expect(body.technician).toBe(techs[1].id);
  expect(body.partners).toEqual([techs[0].id]);
  expect(
    new Date(body.ends_at).getTime() - new Date(body.starts_at).getTime(),
  ).toBe(90 * 60000);
  expect(new Date(body.starts_at).toISOString()).toBe(
    "2026-10-31T13:15:00.000Z",
  );
});
