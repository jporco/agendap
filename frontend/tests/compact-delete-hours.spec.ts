import { test, expect } from "@playwright/test";
import { cardText } from "../src/cardText";
import { groupHours, expandHours, selectGroupDays } from "../src/hoursGroups";

test.use({ baseURL: "http://127.0.0.1:8021" });

test("card text keeps the full line and collapses whitespace", () => {
  const tree = "Árvore 🌳 " + "Cliente ".repeat(15);
  const street = "Rua " + "Endereço ".repeat(20);
  expect(cardText("Curto")).toBe("Curto");
  expect(cardText(tree)).toBe(tree.replace(/\s+/g, " ").trim());
  expect(cardText(tree)).toContain("🌳");
  expect(cardText(street)).toBe(street.replace(/\s+/g, " ").trim());
  expect(cardText("12345678901234567890")).toBe("12345678901234567890");
  expect(cardText("12345678901234567890123456789012345")).toBe(
    "12345678901234567890123456789012345",
  );
  expect(cardText("123456789012345678901234567890123456")).toBe(
    "123456789012345678901234567890123456",
  );
  expect(cardText(" Nome\n  Cliente ")).toBe("Nome Cliente");
});

test("shared hours round-trip and assigning a day preserves the others", () => {
  const hours = {
    "0": [
      { open: "08:00", close: "12:00", on_call: false },
      { open: "13:30", close: "18:00", on_call: false },
    ],
    "1": [
      { open: "08:00", close: "12:00", on_call: false },
      { open: "13:30", close: "18:00", on_call: false },
    ],
    "5": [{ open: "08:00", close: "12:00", on_call: true }],
  };
  const groups = groupHours(hours);
  expect(groups).toHaveLength(2);
  expect(groups[0].days).toEqual([0, 1]);
  expect(expandHours(groups)).toEqual(hours);
  const changed = expandHours(selectGroupDays(groups, groups[1].id, [1, 5]));
  expect(changed[0]).toEqual(hours[0]);
  expect(changed[1]).toEqual(hours[5]);
  expect(changed[5]).toEqual(hours[5]);
  changed[0][0].open = "09:00";
  expect(hours[0][0].open).toBe("08:00");
});

async function login(page: any, date = "2029-10-10") {
  await page.goto(`/?date=${date}`);
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const session = await (await page.request.get("/api/session/")).json();
  return { "X-CSRFToken": session.csrf };
}

test("compact cards, administrator confirmation and erased reports", async ({
  page,
}) => {
  const headers = await login(page);
  const clients = await (await page.request.get("/api/clients/")).json();
  const client = clients.find((row: any) => row.code === "QA-ANDROID");
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const tech = boot.directory.find((row: any) => row.name === "Android QA");
  const services = await (await page.request.get("/api/services/")).json();
  const service = services.find(
    (row: any) => row.name === "Serviço Android QA",
  );
  const response = await page.request.post("/api/appointments/", {
    headers,
    data: {
      client: client.id,
      technician: tech.id,
      service: service.id,
      vehicle: null,
      starts_at: "2029-10-10T09:00:00-03:00",
      ends_at: "2029-10-10T10:00:00-03:00",
      description: "Exclusão e card compacto QA",
      price: "180.00",
      covered: false,
    },
  });
  expect(response.status()).toBe(201);
  const job = await response.json();
  const path = `/api/appointments/${job.id}/permanent-delete/`;
  try {
    await page.reload();
    const card = page.locator(".appointment").filter({
      has: page.locator(".event-client", {
        hasText: cardText(`${job.client_code} · ${job.client_name}`),
      }),
    });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(
        (value) => localStorage.setItem("agenda-theme", value),
        theme,
      );
      await page.reload();
      await expect(card).toBeVisible();
      await expect(card.locator(".event-client")).toHaveText(
        cardText(`${job.client_code} · ${job.client_name}`),
      );
      await expect(card.locator(".event-client")).toHaveAttribute(
        "title",
        `${job.client_code} · ${job.client_name}`,
      );
      await expect(card.locator(".event-address")).toHaveAttribute(
        "title",
        job.client_address,
      );
      for (const selector of [".event-client", ".event-address"]) {
        const result = await card.locator(selector).evaluate((el) => ({
          text: el.textContent || "",
          wrap: getComputedStyle(el).whiteSpace,
          ellipsis: getComputedStyle(el).textOverflow,
        }));
        expect(result.wrap).toBe("nowrap");
        expect(result.ellipsis).toBe("ellipsis");
      }
    }
    await card.locator(".event-open").click();
    const panel = page.getByRole("dialog");
    await panel
      .getByRole("button", { name: "Apagar definitivamente", exact: true })
      .click();
    const confirm = panel.getByRole("button", {
      name: "Confirmar exclusão definitiva",
      exact: true,
    });
    await expect(confirm).toBeEnabled();
    await expect(
      panel.getByText("Digite", { exact: false }),
    ).toHaveCount(0);
    await expect(
      panel.getByText("Esta ação não pode ser desfeita", { exact: false }),
    ).toBeVisible();
    await panel
      .getByRole("button", { name: "Voltar sem apagar", exact: true })
      .click();
    expect(
      (await page.request.get(`/api/appointments/${job.id}/`)).status(),
    ).toBe(200);
    await panel
      .getByRole("button", { name: "Apagar definitivamente", exact: true })
      .click();
    await panel.screenshot({
      path: "../.runtime/qa/permanent-delete-confirm.png",
    });
    await confirm.click();
    await expect(panel).toHaveCount(0);
    await expect(card).toHaveCount(0);
    expect(
      (await page.request.get(`/api/appointments/${job.id}/`)).status(),
    ).toBe(404);
    expect((await page.request.get(`/reports/${job.id}/`)).status()).toBe(404);
    expect(
      (await page.request.get(`/api/clients/${client.id}/`)).status(),
    ).toBe(200);
  } finally {
    const current = await page.request.get(`/api/appointments/${job.id}/`);
    if (current.ok()) {
      const latest = await current.json();
      await page.request.post(path, {
        headers,
        data: { version: latest.version },
      });
    }
  }
});

test("shared weekday hours with independent Saturday, lunch and on-call", async ({
  page,
}) => {
  const headers = await login(page);
  const clients = await (await page.request.get("/api/clients/")).json();
  const client = clients.find((row: any) => row.code === "QA-ANDROID");
  const url = `/api/clients/${client.id}/`;
  try {
    const reset = await page.request.patch(url, {
      headers,
      data: {
        version: client.version,
        business_hours: {},
        business_hours_enabled: false,
      },
    });
    expect(reset.status()).toBe(200);
    await page.reload();
    await page
      .getByRole("button", { name: "Clientes e contratos", exact: true })
      .click();
    await page
      .getByRole("button", { name: `Abrir ${client.data.name}`, exact: true })
      .click();
    const panel = page.getByRole("dialog");
    await panel
      .getByLabel("Mostrar horário de funcionamento deste cliente")
      .check();
    const first = panel.locator(".business-hours-group").first();
    for (const day of ["Segunda", "Terça", "Quarta", "Quinta", "Sexta"]) {
      await expect(
        first.getByLabel(`Aplicar horário 1 em ${day}`, { exact: true }),
      ).toBeChecked();
    }
    await first
      .getByRole("button", { name: "Adicionar período", exact: true })
      .click();
    await first
      .getByLabel("Horário 1 período 1 fecha", { exact: true })
      .fill("12:00");
    await first
      .getByRole("button", { name: "Adicionar período", exact: true })
      .click();
    await first
      .getByLabel("Horário 1 período 2 abre", { exact: true })
      .fill("13:30");
    await panel
      .getByRole("button", { name: "Adicionar horário diferente", exact: true })
      .click();
    await panel
      .getByLabel("Aplicar horário 2 em Sábado", { exact: true })
      .check();
    await panel
      .getByLabel("Horário 2 período 1 plantão", { exact: true })
      .check();
    const summary = panel.getByRole("table", {
      name: "Resumo do funcionamento semanal",
    });
    await expect(
      summary.getByRole("row").filter({ hasText: "Segunda" }),
    ).toContainText("08:00–12:00 / 13:30–18:00");
    await expect(
      summary.getByRole("row").filter({ hasText: "Sábado" }),
    ).toContainText("Plantão");
    await expect(
      summary.getByRole("row").filter({ hasText: "Domingo" }),
    ).toContainText("Fechado");
    await panel.screenshot({
      path: "../.runtime/qa/shared-business-hours.png",
    });
    await panel.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(panel).toHaveCount(0);
    const saved = await (await page.request.get(url)).json();
    for (let day = 0; day < 5; day++) {
      expect(saved.business_hours[day]).toEqual([
        { open: "08:00", close: "12:00", on_call: false },
        { open: "13:30", close: "18:00", on_call: false },
      ]);
    }
    expect(saved.business_hours[5]).toEqual([
      { open: "08:00", close: "12:00", on_call: true },
    ]);
    expect(saved.business_hours[6] || []).toEqual([]);
    await page
      .getByRole("button", { name: `Abrir ${client.data.name}`, exact: true })
      .click();
    await expect(panel.locator(".business-hours-group")).toHaveCount(2);
    await panel.getByRole("button", { name: "Fechar", exact: true }).click();
  } finally {
    const latest = await (await page.request.get(url)).json();
    await page.request.patch(url, {
      headers,
      data: {
        version: latest.version,
        business_hours_enabled: client.business_hours_enabled,
        business_hours: client.business_hours,
      },
    });
  }
});
