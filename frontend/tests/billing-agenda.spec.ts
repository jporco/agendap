import { test, expect } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
test("horários extras dentro da hora, desconto, relatório e confirmação sem overflow", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const call = async (path: string, body?: unknown, method = "GET") =>
    page.evaluate(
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
  const clients = await call("/api/clients/"),
    services = await call("/api/services/"),
    boot = await call("/api/bootstrap/");
  const day = new Date();
  day.setDate(day.getDate() + 110);
  while ([0,6].includes(day.getDay())) day.setDate(day.getDate()+1);
  day.setHours(11, 10, 0, 0);
  const key = day.toLocaleDateString("sv-SE");
  await page.getByLabel("Ir para data").fill(key);
  const created: number[] = [];
  try {
    const service = await call(
      "/api/services/",
      {
        name: "Visita por hora QA " + Date.now(),
        category: "external",
        price: "180.00",
        duration: 60,
        billing_mode: "hourly",
        billing_interval: 60,
        minimum_minutes: 60,
        tolerance_minutes: 0,
      },
      "POST",
    );
    for (const minute of [10, 30]) {
      day.setMinutes(minute);
      const row = await call(
        "/api/appointments/",
        {
          client: clients[0].id,
          service: service.id,
          technician: boot.directory.find((t: any) => t.is_technician).id,
          starts_at: day.toISOString(),
          ends_at: new Date(day.getTime() + 15 * 60000).toISOString(),
          description: "QA horários extras",
          discount_type: "percent",
          discount_value: "10",
        },
        "POST",
      );
      created.push(row.id);
      expect(row.price).toBe("162.00");
    }
    await expect(page.locator(".schedule-cell .appointment")).toHaveCount(2, {
      timeout: 12000,
    });
    const cell = page.locator(".schedule-cell.has-events");
    await expect(cell).toHaveCount(1);
    await expect(cell.locator(".schedule-slot-head > span")).toHaveText(
      "11:00",
    );
    await expect(cell.locator(".event-time").nth(0)).toContainText("11:10");
    await expect(cell.locator(".event-time").nth(1)).toContainText("11:30");
    expect(
      await page.locator(".schedule-slot-head > span").allTextContents(),
    ).not.toContain("11:10");
    await page.screenshot({
      path: "../.runtime/qa/hourly-grid-120.png",
      fullPage: true,
    });
    await cell
      .locator(".appointment")
      .first()
      .dragTo(
        page.locator(".schedule-cell").filter({
          has: page
            .locator(".schedule-slot-head > span")
            .getByText("13:00", { exact: true }),
        }).first(),
      );
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await dialog.locator(".move-actions button").evaluateAll((nodes) =>
          nodes.every((n) => {
            const a = n.getBoundingClientRect(),
              b = n.closest("[role=dialog]")!.getBoundingClientRect();
            return a.left >= b.left && a.right <= b.right + 1;
          }),
        ),
      ).toBe(true);
      if (width === 390)
        await page.screenshot({
          path: "../.runtime/qa/reschedule-390-120.png",
          fullPage: true,
        });
    }
    await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page
      .getByRole("button", { name: "Configurações", exact: true })
      .click();
    await page.getByRole("navigation", { name: "Categorias de configuração" }).getByRole("button", { name: "Ordens de Serviço", exact: true }).click();
    await expect(page.getByLabel("Próximo número de relatório")).toBeVisible();
    await page
      .getByText("Seções padrão da ordem de serviço do cliente", { exact: true })
      .click();
    await expect(
      page.getByLabel("Histórico detalhado de etapas", { exact: true }).first(),
    ).not.toBeChecked();
    await page.screenshot({
      path: "../.runtime/qa/report-billing-settings.png",
      fullPage: true,
    });
    await call(`/api/services/${service.id}/`, { active: false }, "PATCH");
  } finally {
    for (const id of created) {
      const row = await call(`/api/appointments/${id}/`);
      if (row.status === "scheduled")
        await call(
          `/api/appointments/${id}/`,
          { version: row.version, reason: "Encerramento QA" },
          "DELETE",
        );
    }
  }
});
