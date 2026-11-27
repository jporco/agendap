import { test, expect, type Page } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
async function login(
  page: Page,
  user = "androidqaadmin",
  password = "QA-only-admin-439482!",
) {
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill(user);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
}
async function call(page: Page, path: string, body?: unknown, method = "GET") {
  return page.evaluate(
    async ({ path, body, method }) => {
      const csrf =
        document.cookie
          .split("; ")
          .find((x) => x.startsWith("csrftoken="))
          ?.split("=")[1] || "";
      const r = await fetch(path, {
        method,
        headers: { "Content-Type": "application/json", "X-CSRFToken": csrf },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!r.ok) throw Error(await r.text());
      return r.status === 204 ? null : r.json();
    },
    { path, body, method },
  );
}
test("copiar, trocar por arraste, relatório interno direto e exportação offline", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  const boot = await call(page, "/api/bootstrap/"),
    clients = await call(page, "/api/clients/"),
    services = await call(page, "/api/services/");
  const techs = boot.directory.filter((u: any) => u.is_technician);
  expect(techs.length).toBeGreaterThan(1);
  const day = new Date();
  day.setDate(day.getDate() + 510);
  day.setHours(10, 0, 0, 0);
  const key = day.toLocaleDateString("sv-SE");
  await page.getByLabel("Ir para data").fill(key);
  const ids: number[] = [];
  try {
    for (let i = 0; i < 2; i++) {
      const start = new Date(day.getTime() + i * 3 * 3600000);
      const job = await call(
        page,
        "/api/appointments/",
        {
          client: clients[0].id,
          service: services[0].id,
          technician: techs[i].id,
          starts_at: start.toISOString(),
          ends_at: new Date(start.getTime() + 3600000).toISOString(),
          description: "Descrição a copiar QA 150 " + i,
        },
        "POST",
      );
      ids.push(job.id);
    }
    await expect(page.locator(".schedule-cell .appointment")).toHaveCount(2, {
      timeout: 12000,
    });
    await page.locator(".schedule-cell .appointment").first().click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.locator("a").filter({ hasText: "O.S. interna" }),
    ).toHaveAttribute("href", `/reports/${ids[0]}/?internal=1`);
    await expect(
      dialog.getByText("Prioridade normal", { exact: true }),
    ).toHaveCount(0);
    await dialog
      .getByRole("button", { name: "Copiar agendamento", exact: true })
      .click();
    await expect(dialog.getByLabel("O que deve ser feito")).toHaveValue(
      "Descrição a copiar QA 150 0",
    );
    await expect(dialog.getByLabel("Tipo de serviço")).toHaveValue(
      services[0].name,
    );
    const photo = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 200;
      c.height = 100;
      c.getContext("2d")!.fillRect(0, 0, 200, 100);
      return c.toDataURL().split(",")[1];
    });
    await dialog.locator("input[type=file]").setInputFiles({
      name: "preview.png",
      mimeType: "image/png",
      buffer: Buffer.from(photo, "base64"),
    });
    await dialog
      .getByRole("button", { name: "Ampliar prévia da foto 1" })
      .click();
    await expect
      .poll(() =>
        dialog
          .locator(".pending-photo-open img")
          .evaluate((img: HTMLImageElement) => img.naturalWidth),
      )
      .toBe(200);
    await expect(dialog.locator(".pending-photo-open img")).toHaveClass(
      "expanded",
    );
    expect(
      (await dialog.locator(".pending-photo-open img").boundingBox())!.width,
    ).toBeGreaterThan(150);
    await dialog
      .getByRole("button", { name: "Fechar painel", exact: true })
      .click();
    const cards = page.locator(".schedule-cell .appointment");
    await cards.first().dragTo(cards.last());
    await expect(
      page.getByRole("dialog", { name: "Trocar atendimentos" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Inverter técnicos", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Manter horários originais",
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByRole("button", {
        name: "Usar horário do outro atendimento",
        exact: true,
      })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const swapped = await call(page, `/api/appointments/${ids[0]}/`);
    expect(swapped.technician).toBe(techs[1].id);
    expect(new Date(swapped.starts_at).getHours()).toBe(13);
    await page
      .getByRole("button", { name: "Configurações", exact: true })
      .click();
    await page.getByRole("navigation", { name: "Categorias de configuração" }).getByRole("button", { name: "Ordens de Serviço", exact: true }).click();
    await expect(
      page.getByText("Arquivo de ordens de serviço para consulta offline", {
        exact: true,
      }),
    ).toBeVisible();
    const section = page.locator(".offline-export");
    await section.getByLabel("De", { exact: true }).fill(key);
    await section.getByLabel("Até (inclusive)").fill(key);
    const download = page.waitForEvent("download");
    await section
      .getByRole("button", { name: "Exportar período (.zip)", exact: true })
      .click();
    expect((await download).suggestedFilename()).toContain(".zip");
    await page.screenshot({
      path: "../.runtime/qa/settings-150.png",
      fullPage: true,
    });
    expect(errors).toEqual([]);
  } finally {
    for (const id of ids) {
      const row = await call(page, `/api/appointments/${id}/`);
      if (row.status === "scheduled")
        await call(
          page,
          `/api/appointments/${id}/`,
          { version: row.version, reason: "Fim do teste isolado 150" },
          "DELETE",
        );
    }
  }
});
test("presença entre usuários e exclusão administrativa sem apagar histórico", async ({
  page,
  browser,
}) => {
  await login(page);
  const boot = await call(page, "/api/bootstrap/");
  const tech = boot.directory.find((u: any) => u.is_technician);
  const username = "presenceqa" + Date.now();
  const account = await call(
    page,
    "/api/users/",
    {
      username,
      password: "QA-presence-only-394849!",
      role: "manager",
      first_name: "Monitor presença QA",
    },
    "POST",
  );
  const context = await browser.newContext({
      baseURL: "http://127.0.0.1:8021",
    }),
    other = await context.newPage();
  try {
    await login(other, username, "QA-presence-only-394849!");
    const day = new Date();
    day.setHours(10, 0, 0, 0);
    await call(
      other,
      "/api/booking-drafts/",
      {
        token: "72ebaf49-7df9-45c6-90f6-086b4fb3a83f",
        technician: tech.id,
        starts_at: day.toISOString(),
        ends_at: new Date(day.getTime() + 3600000).toISOString(),
      },
      "POST",
    );
    await expect(page.locator(".booking-presence")).toContainText(
      "Monitor presença QA",
      { timeout: 12000 },
    );
    await call(
      other,
      "/api/booking-drafts/",
      { token: "72ebaf49-7df9-45c6-90f6-086b4fb3a83f" },
      "DELETE",
    );
    await expect(page.locator(".booking-presence")).toHaveCount(0, {
      timeout: 12000,
    });
    await page
      .getByRole("button", { name: "Usuários e permissões", exact: true })
      .click();
    const row = page.locator("tr").filter({ hasText: username });
    await row.getByRole("button", { name: /^Excluir / }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Excluir acesso", exact: true })
      .click();
    await expect(row).toHaveCount(0);
  } finally {
    await context.close();
    const users = await call(page, "/api/users/");
    if (users.some((u: any) => u.id === account.id))
      await call(page, `/api/users/${account.id}/`, undefined, "DELETE");
  }
});
