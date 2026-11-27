import { test, expect } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:8021" });
test.beforeEach(async ({ page }) => {
  await page.route("**/api/dispatch-notices/", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/team-messages/alerts/", (r) =>
    r.fulfill({ json: { results: [], has_more: false } }),
  );
});

for (const theme of ["light", "dark"]) {
  test(`exact appointment times remain inline, ordered, readable and responsive (${theme})`, async ({
    page,
  }) => {
    await page.goto("/?date=2030-05-20");
    await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
    await page
      .getByLabel("Senha", { exact: true })
      .fill("QA-only-admin-439482!");
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page.locator(".day-board")).toBeVisible();
    const boot = await (await page.request.get("/api/bootstrap/")).json();
    const tech = boot.directory.find((row: any) => row.name === "Android QA");
    const jobs = ["16:00", "16:30", "16:45"].map((start, index) => ({
      id: 999801 + index,
      identifier: `QAinline${index}`,
      version: 1,
      status: "scheduled",
      client_name: `Cliente de nome longo ${index} para manter o horário visível em telas pequenas`,
      client_code: `QA${index}`,
      technician: tech.id,
      technician_name: tech.name,
      technician_color: tech.color,
      starts_at: `2030-05-20T${start}:00-03:00`,
      ends_at: "2030-05-20T17:00:00-03:00",
      client_business_hours_enabled: false,
      service_name: "Serviço QA",
      description: "Conferência visual",
      creator_name: "Admin QA",
      price: "0.00",
      attachment_count: 0,
    }));
    await page.route("**/api/appointments/?**", (route) =>
      route.fulfill({ json: jobs }),
    );
    await page.evaluate((value) => {
      localStorage.setItem("agenda-theme", value);
    }, theme);
    await page.reload();
    const auto = page.getByLabel("Auto · 7s");
    if (await auto.count()) await auto.uncheck();
    const byId = (job: any) =>
      page.locator(".appointment").filter({
        has: page.getByRole("button", {
          name: `Abrir atendimento #${job.identifier}: ${job.client_name}`,
          exact: true,
        }),
      });
    for (const view of ["Dia", "Semana", "Mês"]) {
      await page.getByRole("button", { name: view, exact: true }).click();
      for (const [i, job] of jobs.entries()) {
        const card = byId(job);
        await expect(card).toHaveClass(/simplified-event/);
        await expect(card.locator(".event-start")).toHaveText(
          `${["16:00", "16:30", "16:45"][i]}${view === "Dia" ? "–" : ""}`,
        );
        await expect(card.locator(".event-start")).toHaveAttribute(
          "datetime",
          job.starts_at,
        );
        const start = (await card.locator(".event-start").boundingBox())!,
          name = (await card.locator(".event-client").boundingBox())!;
        expect(
          Math.abs(start.y + start.height / 2 - name.y - name.height / 2),
        ).toBeLessThan(2);
        expect(start.x + start.width).toBeLessThanOrEqual(name.x);
        expect((await card.boundingBox())!.height).toBeLessThanOrEqual(35);
      }
      if (view === "Dia") {
        const slot = page.locator(".schedule-cell").filter({
          has: page.getByRole("button", {
            name: `Abrir atendimento #${jobs[0].identifier}: ${jobs[0].client_name}`,
            exact: true,
          }),
        });
        await expect(slot.locator(".appointment")).toHaveCount(3);
        await expect(slot.locator(".schedule-slot-head > span")).toHaveCount(0);
        expect(await slot.locator(".event-start").allTextContents()).toEqual([
          "16:00–",
          "16:30–",
          "16:45–",
        ]);
      }
      await page.screenshot({
        path: `../.runtime/qa/inline-${theme}-${view}.png`,
        fullPage: true,
      });
    }
    await page.getByRole("button", { name: "Dia", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 780 });
    for (const job of jobs) {
      const card = byId(job);
      await expect(card.locator(".event-start")).toBeVisible();
      const bounds = (await card.locator(".event-start").boundingBox())!;
      expect(bounds.width).toBeGreaterThan(35);
      expect((await card.boundingBox())!.height).toBeLessThanOrEqual(35);
    }
    await page.screenshot({
      path: `../.runtime/qa/inline-${theme}-mobile.png`,
      fullPage: true,
    });
    const css = await page.locator(".main-column").evaluate((e) => ({
      texture: getComputedStyle(e).backgroundImage,
      muted: getComputedStyle(e).getPropertyValue("--muted").trim(),
    }));
    if (theme === "light")
      expect(css.texture).toContain("repeating-linear-gradient");
    else {
      expect(css.texture).toBe("none");
      expect(css.muted).toBe("#94a5bc");
    }
  });
}

for (const theme of ["light", "dark"]) {
  test(`client O.S. actions have subtle green outline and dialogs fit (${theme})`, async ({
    page,
  }) => {
    await page.goto("/");
    await page.evaluate(
      (value) => localStorage.setItem("agenda-theme", value),
      theme,
    );
    await page.reload();
    await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
    await page
      .getByLabel("Senha", { exact: true })
      .fill("QA-only-admin-439482!");
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page.locator(".day-board")).toBeVisible();
    const jobs = await (
      await page.request.get(
        "/api/appointments/?start=2026-10-10&end=2026-10-12",
      )
    ).json();
    const job = jobs.find(
      (row: any) => row.status === "completed" && row.technician,
    );
    await page.getByLabel("Ir para data").fill(job.starts_at.slice(0, 10));
    await page.getByRole("button", { name: "Semana", exact: true }).click();
    await page
      .getByRole("button", {
        name: `Abrir atendimento #${job.identifier || job.id}: ${job.client_name}`,
        exact: true,
      })
      .click();
    const panel = page.getByRole("dialog");
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      const client = panel.getByRole("button", {
          name: "Reenviar O.S. do cliente",
          exact: true,
        }),
        internal = panel.getByRole("button", {
          name: "Reenviar O.S. interna",
          exact: true,
        });
      await client.scrollIntoViewIfNeeded();
      await expect(client).toBeVisible();
      await expect(internal).toBeVisible();
      const green = await client.evaluate(
        (e) => getComputedStyle(e).borderTopColor,
      );
      expect(green).not.toBe(
        await internal.evaluate((e) => getComputedStyle(e).borderTopColor),
      );
      expect(green).toBe(
        await panel
          .getByRole("link", { name: "O.S. do cliente", exact: true })
          .evaluate((e) => getComputedStyle(e).borderTopColor),
      );
      const size = await panel.evaluate((e) => ({
        width: e.clientWidth,
        scroll: e.scrollWidth,
      }));
      expect(size.scroll).toBeLessThanOrEqual(size.width + 1);
      await page.screenshot({
        path: `../.runtime/qa/os-actions-${theme}-${width}.png`,
        fullPage: true,
      });
    }
  });
}
