import { test, expect } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:8021" });
test("photo-only controls reject documents and upload an additional photo", async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.goto("/?date=2029-12-10");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Agendar", exact: true }),
  ).toBeVisible();
  const headers = {
    "X-CSRFToken": (await (await page.request.get("/api/session/")).json())
      .csrf,
  };
  await page.getByRole("button", { name: "Agendar", exact: true }).click();
  let panel = page.getByRole("dialog");
  await expect(
    panel.getByText("Adicionar fotos", { exact: true }),
  ).toBeVisible();
  const input = panel.locator(".upload-zone input[type=file]");
  await expect(input).toHaveAttribute(
    "accept",
    "image/jpeg,image/png,image/webp",
  );
  const document = {
    name: "documento.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF"),
  };
  await input.setInputFiles(document);
  await expect(panel).toContainText("Aceitas somente fotos JPEG, PNG e WebP");
  await expect(panel.locator(".pending-file")).toHaveCount(0);
  await panel.getByRole("button", { name: "Fechar", exact: true }).click();
  const clients = await (await page.request.get("/api/clients/")).json();
  const services = await (await page.request.get("/api/services/")).json();
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const created = await page.request.post("/api/appointments/", {
    headers,
    data: {
      client: clients.find((r: any) => r.code === "QA-ANDROID").id,
      technician: boot.directory.find((r: any) => r.name === "Android QA").id,
      service: services.find((r: any) => r.name === "Serviço Android QA").id,
      starts_at: "2029-12-10T10:00:00-03:00",
      ends_at: "2029-12-10T11:00:00-03:00",
      description: "QA somente fotos adicionais",
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const job = await created.json();
  try {
    await page.reload();
    const card = page
      .locator(".appointment")
      .filter({ has: page.getByRole("button", { name: `Abrir atendimento #${job.identifier}: ${job.client_name}`, exact: true }) });
    await expect(card).toBeVisible();
    await card.locator(".event-open").click();
    panel = page.getByRole("dialog");
    await panel
      .getByRole("button", { name: "Anexos (0)", exact: true })
      .click();
    await expect(panel.getByLabel("Tipo da foto")).toHaveValue("document");
    await expect(
      panel.getByRole("option", { name: "Foto adicional", exact: true }),
    ).toHaveCount(1);
    await panel
      .locator(".upload-zone input[type=file]")
      .setInputFiles(document);
    await expect(panel).toContainText("Aceitas somente fotos JPEG, PNG e WebP");
    await expect(panel.locator(".pending-file")).toHaveCount(0);
    await panel
      .locator(".upload-zone input[type=file]")
      .setInputFiles("../logos/Logo 20 Anos Ponto Com.png");
    await expect(panel.locator(".pending-file img")).toBeVisible();
    await panel
      .getByRole("button", { name: "Enviar anexos selecionados", exact: true })
      .click();
    await expect(panel.locator(".attachment-grid article")).toHaveCount(1);
    await expect(
      panel.getByRole("heading", { name: "Fotos adicionais", exact: true }),
    ).toBeVisible();
    const image = panel.locator(".attachment-grid img");
    await expect
      .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    await page.screenshot({
      path: "../.runtime/qa/photo-only-detail.png",
      fullPage: true,
    });
  } finally {
    const current = await (
      await page.request.get(`/api/appointments/${job.id}/`)
    ).json();
    const deleted = await page.request.post(
      `/api/appointments/${job.id}/permanent-delete/`,
      {
        headers,
        data: { version: current.version },
      },
    );
    expect(deleted.status()).toBe(204);
  }
});
