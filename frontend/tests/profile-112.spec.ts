import { test, expect } from "@playwright/test";
import { historyEntries } from "../src/appointmentHistory";
test.use({ baseURL: "http://127.0.0.1:8021" });
test("recibo e auditoria de recebimento formam um acontecimento", () => {
  const at = "2030-05-20T09:00:00Z";
  const rows = historyEntries(
    [
      {
        id: -1,
        kind: "mobile_notice_delivered",
        actor_name: "Técnico",
        at,
        received_at: at,
        note: "Recebido",
        latitude: null,
        longitude: null,
        accuracy: null,
      },
    ],
    [
      {
        id: 4,
        action: "mobile_delivered",
        actor: "Técnico",
        at,
        details: { received_at: at, initial_download: true },
      },
    ],
  );
  expect(rows).toHaveLength(1);
  expect(rows[0].audit?.id).toBe(4);
});
for (const theme of ["light", "dark"])
  test(`equipe completa no preview e histórico em português ${theme}`, async ({
    page,
  }) => {
    await page.route("**/api/dispatch-notices/", (r) =>
      r.fulfill({ json: [] }),
    );
    await page.route("**/api/team-messages/alerts/", (r) =>
      r.fulfill({ json: { results: [], has_more: false } }),
    );
    await page.goto("/?date=2030-05-20&view=week");
    await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
    await page
      .getByLabel("Senha", { exact: true })
      .fill("QA-only-admin-439482!");
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page.locator(".week-grid")).toBeVisible();
    const boot = await (await page.request.get("/api/bootstrap/")).json(),
      base = (await (await page.request.get("/api/appointments/")).json())[0],
      tech = boot.directory.find((r: any) => r.name === "Android QA"),
      at = "2030-05-20T08:30:00-03:00";
    const job = {
      ...base,
      id: 989712,
      identifier: "EQUIPEQA",
      status: "scheduled",
      technician: tech.id,
      technician_name: tech.name,
      technician_is_extra: false,
      partner_names: ["Técnico Dois QA", "Técnica Três QA"],
      partner_ids: [99871, 99872],
      execution_mode: "joint",
      starts_at: "2030-05-20T09:00:00-03:00",
      ends_at: "2030-05-20T10:00:00-03:00",
      work_started_at: null,
      completed_at: null,
      events: [],
      activity: null,
      mobile_deliveries: [
        {
          technician: tech.id,
          technician_name: tech.name,
          received_at: at,
          confirmed_at: at,
          initial_download: true,
          via_notification: true,
          delay_seconds: 29,
        },
      ],
    };
    await page.route("**/api/bootstrap/", (r) =>
      r.fulfill({ json: { ...boot, directory: [tech] } }),
    );
    await page.route("**/api/appointments/?**", (r) =>
      r.fulfill({ json: [job] }),
    );
    await page.route(`**/api/appointments/${job.id}/`, (r) =>
      r.fulfill({ json: job }),
    );
    await page.route(`**/api/appointments/${job.id}/attachments/`, (r) =>
      r.fulfill({ json: [] }),
    );
    await page.route(`**/api/appointments/${job.id}/history/`, (r) =>
      r.fulfill({
        json: [
          {
            id: 4,
            action: "mobile_delivered",
            actor: tech.name,
            at,
            details: { received_at: at, initial_download: true },
          },
        ],
      }),
    );
    await page.route("**/api/calendar-blocks/?**", (r) =>
      r.fulfill({ json: { reservations: [], absences: [] } }),
    );
    await page.evaluate((t) => localStorage.setItem("agenda-theme", t), theme);
    await page.reload();
    await page.locator(".appointment").first().hover();
    const preview = page.getByRole("tooltip", {
      name: "Resumo do atendimento #EQUIPEQA",
      exact: true,
    });
    for (const name of [tech.name, "Técnico Dois QA", "Técnica Três QA"])
      await expect(preview).toContainText(name);
    await expect(
      preview.locator("dt").filter({ hasText: /^Técnicos$/ }),
    ).toHaveCount(1);
    await page.screenshot({
      path: `../.runtime/profile-112-20261028/preview-${theme}.png`,
    });
    await page.keyboard.press("Escape");
    await page
      .getByRole("button", {
        name: `Abrir atendimento #EQUIPEQA: ${job.client_name}`,
        exact: true,
      })
      .click();
    const detail = page.getByRole("dialog");
    await detail
      .getByRole("button", { name: "Histórico", exact: true })
      .click();
    await expect(detail.locator(".history-event")).toHaveCount(2);
    await expect(detail).toContainText("Recebido no aplicativo em");
    await expect(detail).toContainText("Primeiro download confirmado");
    await expect(detail).not.toContainText("received at");
    await expect(detail).not.toContainText("initial download");
    await page.screenshot({
      path: `../.runtime/profile-112-20261028/history-${theme}.png`,
    });
  });
