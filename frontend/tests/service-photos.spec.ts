import { test, expect } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
test("técnico troca serviço pelo catálogo e gerencia somente as próprias fotos", async ({
  page,
}) => {
  const login = async (username: string, password: string) => {
    await page.goto("/");
    await page.getByLabel("Usuário", { exact: true }).fill(username);
    await page.getByLabel("Senha", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page.locator(".day-board")).toBeVisible();
  };
  await login("androidqaadmin", "QA-only-admin-439482!");
  const cookies = await page.context().cookies();
  const adminHeaders = {
    Cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; "),
    "X-CSRFToken": cookies.find((c) => c.name === "csrftoken")!.value,
  };
  const get = async (path: string) => (await page.request.get(path)).json();
  const boot = await get("/api/bootstrap/"),
    clients = await get("/api/clients/"),
    services = await get("/api/services/");
  const technician = boot.directory.find((u: any) => u.name === "Android QA");
  const contract = services.find((s: any) => s.name === "Contrato Android QA"),
    visit = services.find((s: any) => s.name === "Serviço Android QA");
  const day = new Date();
  day.setDate(day.getDate() + 370);
  day.setHours(10, 0, 0, 0);
  const response = await page.request.post("/api/appointments/", {
    headers: adminHeaders,
    data: {
      client: clients[0].id,
      technician: technician.id,
      service: contract.id,
      starts_at: day.toISOString(),
      ends_at: new Date(day.getTime() + 3600000).toISOString(),
      description: "Web QA descrição e serviço",
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const job = await response.json();
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 80;
    c.height = 80;
    c.getContext("2d")!.fillRect(0, 0, 80, 80);
    return c.toDataURL().split(",")[1];
  });
  const photo = Buffer.from(png, "base64");
  try {
    const uploaded = await page.request.post(
      `/api/appointments/${job.id}/attachments/`,
      {
        headers: adminHeaders,
        multipart: {
          category: "before",
          file: {
            name: "nome-original-privado.png",
            mimeType: "image/png",
            buffer: photo,
          },
        },
      },
    );
    expect(uploaded.ok()).toBe(true);
    await page.context().clearCookies();
    await login("mobileqa", "QA-only-test-934873!");
    await page.getByLabel("Ir para data").fill(day.toLocaleDateString("sv-SE"));
    const card = page
      .locator(".appointment")
      .filter({ hasText: "#" + String(job.id).padStart(4, "0") });
    await expect(card).toBeVisible();
    await card.click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByRole("button", { name: "Alterar tipo de serviço", exact: true })
      .click();
    await dialog
      .getByLabel("Novo tipo de serviço")
      .selectOption(String(visit.id));
    await dialog
      .getByRole("button", { name: "Confirmar troca de serviço", exact: true })
      .click();
    await expect(dialog.locator(".detail-overview")).toContainText("180");
    await dialog
      .getByRole("button", { name: "Anexos (1)", exact: true })
      .click();
    await expect(
      dialog.locator(".attachment-grid article").first(),
    ).toContainText("Foto 1");
    await expect(
      dialog.getByRole("button", { name: "Retirar", exact: true }),
    ).toHaveCount(0);
    await dialog
      .locator("input[type=file]")
      .first()
      .setInputFiles({
        name: "outro-arquivo-original.png",
        mimeType: "image/png",
        buffer: photo,
      });
    await dialog
      .getByLabel("Foto 1 · Descrição (opcional)")
      .fill("Impressora antes do serviço");
    await dialog
      .getByRole("button", { name: "Enviar anexos selecionados", exact: true })
      .click();
    await expect(dialog.locator(".attachment-grid article")).toHaveCount(2);
    await expect(dialog).not.toContainText(
      "original",
    );
    await dialog
      .getByRole("button", { name: "Editar descrição", exact: true })
      .click();
    await dialog
      .getByLabel("Descrição do anexo")
      .fill("Impressora depois da limpeza");
    await dialog
      .getByRole("button", { name: "Salvar descrição", exact: true })
      .click();
    await expect(dialog.locator(".attachment-grid article > strong").filter({hasText:"Impressora depois da limpeza"})).toBeVisible();
    await expect(dialog.getByRole("button",{name:"Salvar descrição",exact:true})).toHaveCount(0);
    await page.screenshot({
      path: "../.runtime/qa/own-photo-description-web.png",
    });
    await dialog.getByRole("button", { name: "Retirar", exact: true }).click();
    await expect(
      dialog.getByRole("button", { name: "Confirmar retirada", exact: true }),
    ).toBeVisible();
    await dialog
      .getByRole("button", { name: "Confirmar retirada", exact: true })
      .click();
    await expect(dialog.locator(".attachment-grid article")).toHaveCount(1);
  } finally {
    const current = await page.request.get(`/api/appointments/${job.id}/`, {
      headers: adminHeaders,
    });
    const result = await page.request.delete(`/api/appointments/${job.id}/`, {
      headers: adminHeaders,
      data: {
        version: (await current.json()).version,
        reason: "Fim de teste isolado de serviços e fotos",
      },
    });
    expect(result.status()).toBe(204);
  }
});
