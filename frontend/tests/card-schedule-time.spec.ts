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
  test(`card time opens scheduling separately from preview in every view (${theme})`, async ({
    page,
  }) => {
    const { boot, tech } = await login(page, theme);
    const job = {
      id: 997901,
      identifier: "QAcardtime",
      version: 1,
      status: "scheduled",
      client_name: "Cliente de teste de horário",
      client_code: "QAH",
      technician: tech.id,
      technician_name: tech.name,
      technician_color: tech.color,
      starts_at: "2030-05-20T16:30:00-03:00",
      ends_at: "2030-05-20T17:30:00-03:00",
      service_name: "Serviço QA",
      description: "Conferir equipamento",
      resolution: "Relato QA",
      creator_name: "Admin QA",
      price: "0.00",
      attachment_count: 0,
    };
    let canCreate = true;
    await page.route("**/api/bootstrap/", (route) =>
      route.fulfill({
        json: {
          ...boot,
          company: { ...boot.company, allow_overlaps: false },
          user: {
            ...boot.user,
            capabilities: {
              ...boot.user.capabilities,
              create_appointments: canCreate,
            },
          },
        },
      }),
    );
    await page.route("**/api/appointments/?**", (route) =>
      route.fulfill({ json: [job] }),
    );
    await page.reload();
    await page.getByLabel("Auto · 7s").uncheck();
    const card = page.locator(".appointment").filter({
      has: page.getByRole("button", {
        name: `Abrir atendimento #${job.identifier}: ${job.client_name}`,
        exact: true,
      }),
    });
    const button = card.getByRole("button", {
      name: `Agendar para ${tech.name} às 16:30`,
      exact: true,
    });
    const preview = page.getByRole("tooltip", {
      name: `Resumo do atendimento #${job.identifier}`,
      exact: true,
    });
    const hint = page.getByRole("tooltip", {
      name: "Clique para agendar aqui",
      exact: true,
    });
    for (const view of ["Dia", "Semana", "Mês"]) {
      await page.getByRole("button", { name: view, exact: true }).click();
      const bounds = (await card.boundingBox())!;
      await card.hover({
        position: { x: bounds.width - 8, y: bounds.height / 2 },
      });
      await expect(preview).toBeVisible();
      await button.hover();
      await expect(preview).toHaveCount(0);
      await expect(hint).toBeVisible();
      await hint.hover();
      await expect(hint).toBeVisible();
      await expect(preview).toHaveCount(0);
      const hintBounds = (await hint.boundingBox())!;
      const cardBounds = (await card.boundingBox())!;
      expect(hintBounds.y + hintBounds.height).toBeLessThanOrEqual(
        cardBounds.y + 4,
      );
      expect(hintBounds.x).toBeGreaterThanOrEqual(0);
      await page.screenshot({
        path: `../.runtime/qa/card-time-${theme}-${view}-hint.png`,
      });
      await button.click();
      const panel = page.getByRole("dialog");
      await expect(
        panel.getByRole("heading", { name: "Novo atendimento", exact: true }),
      ).toBeVisible();
      await expect(
        panel.getByRole("combobox", {
          name: "Técnico responsável",
          exact: true,
        }),
      ).toHaveValue(tech.name);
      await expect(
        panel.getByLabel("Horário de início", { exact: true }),
      ).toHaveValue("16:30");
      await expect(panel.getByLabel("Data", { exact: true })).toHaveValue(
        "2030-05-20",
      );
      await panel
        .getByLabel("Horário de início", { exact: true })
        .fill("17:30");
      await panel
        .getByRole("button", { name: "Fechar painel", exact: true })
        .click();
      await page.mouse.move(0, 0);
    }
    await page.getByRole("button", { name: "Dia", exact: true }).click();
    await page
      .getByRole("button", { name: "Expandir cards da agenda", exact: true })
      .click();
    await button.focus();
    await expect(hint).toBeVisible();
    await expect(preview).toHaveCount(0);
    await button.press("Escape");
    await expect(hint).toHaveCount(0);
    await button.press("Enter");
    await expect(
      page.getByRole("dialog").getByLabel("Horário de início", { exact: true }),
    ).toHaveValue("16:30");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Fechar painel", exact: true })
      .click();
    canCreate = false;
    await page.reload();
    await expect(card.locator(".slot-time")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Agendar", exact: true }),
    ).toHaveCount(0);
  });
}

test("top scheduling uses current minute at each click but preserves selected calendar day", async ({
  page,
}) => {
  await login(page);
  await page.clock.setFixedTime(new Date("2030-05-21T14:47:35-03:00"));
  for (const [iso, expected] of [
    ["2030-05-21T14:47:35-03:00", "14:47"],
    ["2030-05-21T15:02:59-03:00", "15:02"],
  ]) {
    await page.clock.setFixedTime(new Date(iso));
    await page.getByRole("button", { name: "Agendar", exact: true }).click();
    const panel = page.getByRole("dialog");
    await expect(
      panel.getByLabel("Horário de início", { exact: true }),
    ).toHaveValue(expected);
    await expect(panel.getByLabel("Data", { exact: true })).toHaveValue(
      "2030-05-20",
    );
    await panel
      .getByRole("button", { name: "Fechar painel", exact: true })
      .click();
  }
});
