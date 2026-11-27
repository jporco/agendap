import { test, expect } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
async function login(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
}
test("endereço distingue clientes iguais na busca local e na API", async ({
  page,
}) => {
  await page.route("**/api/clients/search/", (route) =>
    route.fulfill({
      json: {
        results: [
          {
            id: 999991,
            code: "QA1",
            data: { name: "Cliente igual", address: "Rua Um, 20 · Centro" },
            version: 1,
          },
          {
            id: 999992,
            code: "QA2",
            data: { name: "Cliente igual", address: "Rua Dois, 90 · Bairro" },
            version: 1,
          },
        ],
        total: 2,
        page: 1,
        pages: 1,
      },
    }),
  );
  await page.route("**/api/store-clients/status/", (route) =>
    route.fulfill({ json: { configured: true } }),
  );
  await page.route("**/api/store-clients/search/", (route) =>
    route.fulfill({
      json: {
        results: [
          {
            external_id: "999991",
            code: "QA1",
            name: "Cliente igual",
            address: "Rua Um, 20 · Centro",
            city: "Cidade",
            state: "RS",
          },
          {
            external_id: "999992",
            code: "QA2",
            name: "Cliente igual",
            address: "Rua Dois, 90 · Bairro",
            city: "Cidade",
            state: "RS",
          },
        ],
        total: 2,
        page: 1,
        pages: 1,
      },
    }),
  );
  await login(page);
  await page.getByRole("button", { name: "Agendar", exact: true }).click();
  await page.getByLabel("Cliente", { exact: true }).fill("Cliente igual");
  const results = page.locator(".client-picker-list");
  await expect(results).toContainText("Rua Um, 20 · Centro");
  await expect(results).toContainText("Rua Dois, 90 · Bairro");
  await results
    .getByRole("button", { name: "Buscar na API", exact: true })
    .click();
  await expect(
    results.locator("button").filter({ hasText: "Loja · cód." }),
  ).toHaveCount(2);
  await expect(
    results.locator("button").filter({ hasText: "Loja · cód." }).first(),
  ).toContainText("Rua Um, 20 · Centro");
  await expect(
    results.locator("button").filter({ hasText: "Loja · cód." }).last(),
  ).toContainText("Rua Dois, 90 · Bairro");
  await page.screenshot({
    path: "../.runtime/qa/customer-addresses.png",
    fullPage: true,
  });
});
test("carro tem nome e placa, ícone abre anexos e foto autenticada", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  const call = async (path: string, body?: unknown, method = "GET") =>
    page.evaluate(
      async ({ path, body, method }) => {
        const csrf =
          document.cookie
            .split("; ")
            .find((x) => x.startsWith("csrftoken="))
            ?.split("=")[1] || "";
        const response = await fetch(path, {
          method,
          headers: { "Content-Type": "application/json", "X-CSRFToken": csrf },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        if (!response.ok) throw Error(await response.text());
        return response.status === 204 ? null : response.json();
      },
      { path, body, method },
    );
  const clients = await call("/api/clients/"),
    services = await call("/api/services/"),
    vehicles = await call("/api/vehicles/"),
    boot = await call("/api/bootstrap/");
  const day = new Date();
  day.setDate(day.getDate() + 180);
  day.setHours(9, 30, 0, 0);
  let job: any;
  try {
    job = await call(
      "/api/appointments/",
      {
        client: clients[0].id,
        service: services[0].id,
        technician: boot.directory.find((t: any) => t.is_technician).id,
        vehicle: vehicles[0].id,
        description: "Foto e veículo QA",
        starts_at: day.toISOString(),
        ends_at: new Date(day.getTime() + 3600000).toISOString(),
      },
      "POST",
    );
    await page.evaluate(async (id) => {
      const csrf =
        document.cookie
          .split("; ")
          .find((x) => x.startsWith("csrftoken="))
          ?.split("=")[1] || "";
      const canvas = document.createElement("canvas");
      canvas.width = 100;
      canvas.height = 100;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#155fc6";
      ctx.fillRect(0, 0, 100, 100);
      const blob = await new Promise<Blob>((resolve) =>
        canvas.toBlob((b) => resolve(b!), "image/jpeg"),
      );
      const form = new FormData();
      form.append("category", "before");
      form.append("file", blob, "antes.jpg");
      const response = await fetch(`/api/appointments/${id}/attachments/`, {
        method: "POST",
        headers: { "X-CSRFToken": csrf },
        body: form,
      });
      if (!response.ok) throw Error(await response.text());
    }, job.id);
    await page.getByLabel("Ir para data").fill(day.toLocaleDateString("sv-SE"));
    // The service card does not repeat the description: identify it by its immutable ID.
    const appointment = page
      .locator(".appointment")
      .filter({ hasText: "#" + String(job.id).padStart(4, "0") });
    await expect(appointment).toBeVisible();
    await expect(appointment.locator(".event-vehicle")).toHaveAttribute(
      "title",
      job.vehicle_name,
    );
    await appointment.locator(".event-vehicle").hover();
    await expect(appointment.locator(".event-attachment")).toBeVisible();
    await appointment.locator(".event-attachment").click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("link", { name: "Visualizar foto", exact: true }),
    ).toBeVisible();
    const image = dialog.locator(".attachment-grid img");
    await expect(image).toBeVisible();
    await expect
      .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBe(100);
    const href = await dialog
      .getByRole("link", { name: "Visualizar foto", exact: true })
      .getAttribute("href");
    const photo = await page.request.get(href!);
    expect(photo.ok()).toBe(true);
    expect(photo.headers()["content-type"]).toBe("image/jpeg");
    await page.screenshot({
      path: "../.runtime/qa/attachment-preview.png",
      fullPage: true,
    });
    await dialog.getByRole("button", {name:"Fechar painel",exact:true}).click();
    await appointment.click();
    await expect(dialog).toBeVisible();
    const box = await dialog.boundingBox();
    expect(Math.abs(box!.x+box!.width/2-720)).toBeLessThan(2);
    expect(Math.abs(box!.y+box!.height/2-500)).toBeLessThan(2);
    expect(box!.height).toBeLessThan(850);
    await expect(dialog.getByText("Valores adicionais a cobrar",{exact:true})).toBeHidden();
    await page.screenshot({path:"../.runtime/qa/centered-appointment-details.png"});
    await dialog.getByRole("button",{name:"Valores",exact:true}).click();
    await expect(dialog.getByText("Valores adicionais a cobrar",{exact:true})).toBeHidden();
    await dialog.getByRole("button",{name:"Editar",exact:true}).click();
    await expect(dialog.getByText("Valores adicionais a cobrar",{exact:true})).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    if (job) {
      const row = await call(`/api/appointments/${job.id}/`);
      await call(
        `/api/appointments/${job.id}/`,
        { version: row.version, reason: "Fim do teste isolado de anexos" },
        "DELETE",
      );
    }
  }
});
