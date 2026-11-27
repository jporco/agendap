import { test, expect } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });

async function login(page: any, theme = "light") {
  await page.goto("/?date=2030-05-20");
  await page.evaluate(
    (value: string) => localStorage.setItem("agenda-theme", value),
    theme,
  );
  await page.reload();
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const tech = boot.directory.find((row: any) => row.name === "Android QA");
  return { boot, tech };
}

for (const theme of ["light", "dark"]) {
  test(`empty hours are centered, mouse/keyboard hints work and scheduling is prefilled (${theme})`, async ({
    page,
  }) => {
    const { tech } = await login(page, theme);
    await page.route("**/api/appointments/?**", (route) =>
      route.fulfill({ json: [] }),
    );
    await page.reload();
    await expect(page.locator(".slot-plus")).toHaveCount(0);
    const column = page.locator(".technician-day").filter({
      has: page.locator(".schedule-tech-head strong", { hasText: tech.name }),
    });
    const cell = column.locator('[data-slot-hour="15:00"]'),
      button = cell.getByRole("button", {
        name: `Agendar para ${tech.name} às 15:00`,
        exact: true,
      });
    await expect(button).toHaveText("15:00");
    const a = (await cell.boundingBox())!,
      b = (await button.boundingBox())!;
    expect(Math.abs(a.x + a.width / 2 - b.x - b.width / 2)).toBeLessThan(2);
    expect(Math.abs(a.y + a.height / 2 - b.y - b.height / 2)).toBeLessThan(3);
    const auto = page.getByLabel("Auto · 7s");
    if (await auto.count()) await auto.uncheck();
    let requests = 0;
    page.on("request", (request) => {
      if (request.url().includes("/api/")) requests++;
    });
    await button.hover();
    const hint = page.getByRole("tooltip", {
      name: "Clique para agendar aqui",
      exact: true,
    });
    await expect(hint).toBeVisible();
    await page.screenshot({
      path: `../.runtime/qa/slot-time-${theme}-hint.png`,
      fullPage: true,
    });
    await page.mouse.move(0, 0);
    await expect(hint).toHaveCount(0);
    await button.focus();
    await expect(hint).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(hint).toHaveCount(0);
    expect(requests).toBe(0);
    await page.keyboard.press("Enter");
    const panel = page.getByRole("dialog");
    await expect(panel).toBeVisible();
    await expect(
      panel.getByRole("combobox", { name: "Técnico responsável", exact: true }),
    ).toHaveValue(tech.name);
    await expect(
      panel.getByLabel("Horário de início", { exact: true }),
    ).toHaveValue("15:00");
    await expect(panel.getByLabel("Data", { exact: true })).toHaveValue(
      "2030-05-20",
    );
    await panel
      .getByRole("button", { name: "Fechar painel", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Expandir cards da agenda", exact: true })
      .click();
    await expect(button).toHaveText("15:00");
    const expandedCell = (await cell.boundingBox())!,
      expandedButton = (await button.boundingBox())!;
    expect(
      Math.abs(
        expandedCell.x +
          expandedCell.width / 2 -
          expandedButton.x -
          expandedButton.width / 2,
      ),
    ).toBeLessThan(2);
    await page
      .getByRole("button", { name: "Recolher cards da agenda", exact: true })
      .click();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(button).toBeVisible();
    await button.click();
    await expect(
      panel.getByLabel("Horário de início", { exact: true }),
    ).toHaveValue("15:00");
    await page.screenshot({
      path: `../.runtime/qa/slot-time-${theme}-mobile.png`,
      fullPage: true,
    });
  });
}

test("occupied and completed intervals stay protected and view-only users cannot schedule", async ({
  page,
}) => {
  const { boot, tech } = await login(page);
  const base = {
    version: 1,
    client_name: "Cliente QA",
    technician: tech.id,
    technician_name: tech.name,
    technician_color: tech.color,
    service_name: "Serviço QA",
    price: "0.00",
    attachment_count: 0,
  };
  const jobs = [
    {
      ...base,
      id: 998901,
      identifier: "QAbusy",
      status: "working",
      starts_at: "2030-05-20T09:00:00-03:00",
      ends_at: "2030-05-20T11:00:00-03:00",
      occupied_until: "2030-05-20T11:00:00-03:00",
    },
    {
      ...base,
      id: 998902,
      identifier: "QAclosed",
      status: "completed",
      starts_at: "2030-05-20T12:00:00-03:00",
      ends_at: "2030-05-20T13:00:00-03:00",
      occupied_until: "2030-05-20T13:37:00-03:00",
    },
  ];
  let canCreate = true;
  await page.route("**/api/bootstrap/", (route) =>
    route.fulfill({
      json: {
        ...boot,
        user: {
          ...boot.user,
          capabilities: {
            ...boot.user.capabilities,
            create_appointments: canCreate,
          },
        },
        company: { ...boot.company, allow_overlaps: false },
      },
    }),
  );
  await page.route("**/api/appointments/?**", (route) =>
    route.fulfill({ json: jobs }),
  );
  await page.reload();
  const column = page.locator(".technician-day").filter({
    has: page.locator(".schedule-tech-head strong", { hasText: tech.name }),
  });
  await expect(column.locator(".appointment")).toHaveCount(2);
  await expect(
    column.locator('[data-slot-hour="09:00"] .schedule-slot-head .slot-time'),
  ).toHaveCount(0);
  await expect(
    column.locator('[data-slot-hour="09:00"] .inline-slot-time .slot-time'),
  ).toHaveText("09:00");
  await expect(
    column.locator('[data-slot-hour="10:00"] .slot-time'),
  ).toHaveCount(0);
  await expect(column.locator('[data-slot-hour="09:00"]')).toHaveClass(
    /span-rows/,
  );
  await expect(column.locator('[data-slot-hour="10:00"]')).toHaveCount(0);
  const available = column.locator(".free-tail .slot-time");
  await expect(available).toHaveText("13:37");
  await available.click();
  await expect(
    page.getByRole("dialog").getByLabel("Horário de início", { exact: true }),
  ).toHaveValue("13:37");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Fechar painel", exact: true })
    .click();
  canCreate = false;
  await page.reload();
  await expect(page.locator(".slot-time")).toHaveCount(0);
  await expect(
    column.locator('[data-slot-hour="15:00"] .schedule-slot-head > span'),
  ).toHaveText("15:00");
});
