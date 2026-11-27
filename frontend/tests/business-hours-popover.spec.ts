import { test, expect } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:8021" });

test("left clock floats over clients, cards and dialogs without shifting layout", async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.goto("/?date=2029-10-12");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const session = await (await page.request.get("/api/session/")).json();
  const headers = { "X-CSRFToken": session.csrf };
  const clients = await (await page.request.get("/api/clients/")).json();
  const client = clients.find((c: any) => c.code === "QA-ANDROID");
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const tech = boot.directory.find((t: any) => t.name === "Android QA");
  const services = await (await page.request.get("/api/services/")).json();
  const service = services.find((s: any) => s.name === "Serviço Android QA");
  const hours = {
    "0": [{ open: "09:00", close: "17:00", on_call: false }],
    "5": [{ open: "08:00", close: "12:00", on_call: true }],
  };
  const saved = await page.request.patch(`/api/clients/${client.id}/`, {
    headers,
    data: {
      version: client.version,
      business_hours_enabled: true,
      business_hours: hours,
    },
  });
  expect(saved.ok()).toBeTruthy();
  let job: any;
  try {
    const result = await page.request.post("/api/appointments/", {
      headers,
      data: {
        client: client.id,
        technician: tech.id,
        service: service.id,
        vehicle: null,
        starts_at: "2029-10-12T09:00:00-03:00",
        ends_at: "2029-10-12T10:00:00-03:00",
        description: "Popover QA",
        price: "180.00",
        covered: false,
      },
    });
    expect(result.status()).toBe(201);
    job = await result.json();
    for (const theme of ["light", "dark"]) {
      await page.evaluate(
        (value) => localStorage.setItem("agenda-theme", value),
        theme,
      );
      await page.reload();
      const card = page
        .locator(".appointment")
        .filter({
          has: page.getByRole("button", {
            name: `Abrir atendimento #${job.identifier}: ${job.client_name}`,
            exact: true,
          }),
        });
      await expect(card).toBeVisible();
      const clock = card.locator(".business-hours-trigger");
      const before = await card.boundingBox();
      const bounds = await clock.boundingBox();
      const name = await card.locator(".event-client").boundingBox();
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(name!.x);
      await clock.click();
      const popup = page.getByRole("dialog", {
        name: "Horários de funcionamento",
      });
      await expect(popup).toBeVisible();
      await expect(page.locator("dialog[open]")).toHaveCount(0);
      expect(await card.boundingBox()).toEqual(before);
      await expect(
        popup.getByText("09:00 – 17:00", { exact: true }),
      ).toBeVisible();
      await expect(
        popup.getByText("Fechado — Plantão disponível", { exact: true }),
      ).toBeVisible();
      await page.screenshot({
        path: test.info().outputPath(`agenda-hours-${theme}.png`),
      });
      await popup.getByRole("button", { name: "Fechar horários" }).click();
      await expect(popup).toBeHidden();
      await expect(clock).toBeFocused();
      await clock.click();
      await page.keyboard.press("Escape");
      await expect(popup).toBeHidden();
      await card.locator(".event-open").click();
      const detail = page.locator("dialog[open]");
      await detail.locator(".business-hours-trigger").click();
      await expect(popup).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(popup).toBeHidden();
      await expect(detail).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(detail).toHaveCount(0);
      const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
      if (await menu.count()) await menu.click();
      await page
        .getByRole("button", { name: "Clientes e contratos", exact: true })
        .click();
      const row = page
        .locator("tr")
        .filter({
          has: page.getByRole("button", {
            name: `Abrir ${client.data.name}`,
            exact: true,
          }),
        });
      const rowBefore = await row.boundingBox();
      await row.locator(".business-hours-trigger").click();
      await expect(popup).toBeVisible();
      expect(await row.boundingBox()).toEqual(rowBefore);
      await page.screenshot({
        path: test.info().outputPath(`clients-hours-${theme}.png`),
      });
      await page.getByRole("heading", { name: "Clientes e contratos", exact: true }).click();
      await expect(popup).toBeHidden();
      await page.getByRole("button", { name: /^Agenda(?: \d+)?$/ }).click();
    }
    await page.setViewportSize({ width: 390, height: 720 });
    const card = page
      .locator(".appointment")
      .filter({
        has: page.getByRole("button", {
          name: `Abrir atendimento #${job.identifier}: ${job.client_name}`,
          exact: true,
        }),
      });
    await card.locator(".business-hours-trigger").click();
    const popup = page.getByRole("dialog", {
      name: "Horários de funcionamento",
    });
    await expect(popup).toBeVisible();
    const box = await popup.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    expect(box!.y + box!.height).toBeLessThanOrEqual(720);
    await page.screenshot({ path: test.info().outputPath("hours-narrow.png") });
  } finally {
    test.setTimeout(test.info().timeout + 10000);
    if (job) {
      const current = await (
        await page.request.get(`/api/appointments/${job.id}/`)
      ).json();
      const removed = await page.request.post(
        `/api/appointments/${job.id}/permanent-delete/`,
        {
          headers,
          data: { version: current.version },
        },
      );
      expect(removed.ok()).toBeTruthy();
    }
    const latest = await (
      await page.request.get(`/api/clients/${client.id}/`)
    ).json();
    const restored = await page.request.patch(`/api/clients/${client.id}/`, {
      headers,
      data: {
        version: latest.version,
        business_hours_enabled: client.business_hours_enabled,
        business_hours: client.business_hours,
        business_on_call_days: client.business_on_call_days,
        business_hours_note: client.business_hours_note,
      },
    });
    expect(restored.ok()).toBeTruthy();
  }
});
