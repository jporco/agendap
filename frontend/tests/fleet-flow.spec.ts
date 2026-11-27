import { test, expect, type Page } from "@playwright/test";
import { monitorItems } from "../src/monitor/slots";
import { slotSpans } from "../src/daySpan";
test.use({ baseURL: "http://127.0.0.1:8021" });
async function login(page: Page) {
  await page.clock.setFixedTime("2026-10-23T12:00:00-03:00");
  await page.route("**/api/dispatch-notices/", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/team-messages/alerts/", (r) =>
    r.fulfill({ json: { results: [], has_more: false } }),
  );
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.isVisible()) await menu.click();
}
test("alerta somente some depois de confirmar ciência e regras salvam separadamente", async ({
  page,
}) => {
  let read = false;
  let policy = {
    checklist_required: false,
    transfer_checklist_required: false,
    pass_checklist_required: false,
    revision: "qa-revision",
  };
  const row = {
    id: 999901,
    vehicle_name: "Montana QA",
    plate: "QATEST8",
    actor: "Técnico QA",
    occurred_at: "2026-10-23T08:00:00-03:00",
    problems: ["Freios"],
  };
  await page.route(/\/api\/fleet\/problem-alerts\/(?:\?summary=1)?$/, (r) =>
    r.fulfill({ json: { unread: read ? 0 : 1, results: read ? [] : [row] } }),
  );
  await page.route("**/api/fleet/problem-alerts/999901/", (r) => {
    if (r.request().method() === "POST") {
      read = true;
      return r.fulfill({ json: { seen: true } });
    }
    return r.fulfill({
      json: {
        ...row,
        inspection: {
          odometer: 1000,
          fuel: "half",
          answers: { brakes: false },
          items: { brakes: "Freios" },
          notes: "Ruído ao frear",
          photos: [],
        },
      },
    });
  });
  await page.route("**/api/fleet/policy/", async (r) => {
    if (r.request().method() === "POST") policy = r.request().postDataJSON();
    await r.fulfill({ json: policy });
  });
  await login(page);
  const fleet = page
    .locator(".sidebar")
    .getByRole("button", { name: /^Frota/ });
  await expect(fleet.locator(".fleet-alert-count")).toHaveText("1");
  expect(read).toBe(false);
  await fleet.click();
  await expect(
    page.getByRole("heading", { name: "Problemas relatados" }),
  ).toBeVisible();
  expect(read).toBe(false);
  await page.getByRole("button", { name: /Montana QA.*QATEST8/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByText("Ruído ao frear", { exact: true })).toBeVisible();
  expect(read).toBe(false);
  await page.getByRole("button",{name:"Ciente",exact:true}).click();
  await expect.poll(() => read).toBe(true);
  await expect(fleet.locator(".fleet-alert-count")).toHaveCount(0);

  await page.getByRole("button", { name: "Checklist", exact: true }).click();
  await expect(
    page.getByLabel("Checklist no primeiro uso do dia"),
  ).not.toBeChecked();
  await expect(
    page.getByLabel("Checklist na troca de responsável"),
  ).not.toBeChecked();
  await expect(
    page.getByLabel("Checklist ao passar o carro para outro"),
  ).not.toBeChecked();
  await page.getByLabel("Checklist ao passar o carro para outro").check();
  await page.getByRole("button", { name: "Salvar regras" }).click();
  await expect.poll(() => policy.pass_checklist_required).toBe(true);
  expect(policy.checklist_required).toBe(false);
  expect(policy.transfer_checklist_required).toBe(false);
  await page.screenshot({
    path: "../.runtime/fleet-flow-20261023/fleet-policy.png",
    fullPage: true,
  });
});
test("folga ocupa um bloco contínuo e aparece no monitor sem horários livres sobrepostos", async ({
  page,
}) => {
  await login(page);
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const tech = boot.directory.find((t: any) => t.name === "Android QA");
  expect(tech).toBeTruthy();
  await page.route("**/api/bootstrap/", (r) =>
    r.fulfill({ json: { ...boot, directory: [tech] } }),
  );
  const day = "2026-10-23";
  const absence = {
    id: 999902,
    technician: tech.id,
    technician_name: tech.name,
    starts_at: `${day}T08:00:00-03:00`,
    ends_at: `${day}T12:30:00-03:00`,
    kind: "leave",
    note: "Folga técnica QA",
    version: 1,
  };
  await page.route("**/api/appointments/?**", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/calendar-blocks/?**", (r) =>
    r.fulfill({ json: { reservations: [], absences: [absence] } }),
  );
  await page.reload();
  await expect(page.locator(".absence-slot")).toHaveCount(1);
  await expect(page.locator(".absence-slot")).toContainText("08:00 — 12:30");
  const span = page
    .locator(".schedule-cell")
    .filter({ has: page.locator(".absence-slot") });
  await expect(span).toHaveClass(/span-rows/);
  await page.screenshot({
    path: "../.runtime/fleet-flow-20261023/absence-agenda.png",
    fullPage: true,
  });
  await page.goto("/monitor");
  await expect(page.locator(".monitor-absence")).toHaveCount(1);
  await expect(page.locator(".monitor-absence")).toContainText("08:00 · 12:30");
  await expect(page.locator(".monitor-absence")).toContainText(
    "Folga técnica QA",
  );
  await page.screenshot({
    path: "../.runtime/fleet-flow-20261023/absence-monitor.png",
    fullPage: true,
  });
});
test("períodos que atravessam meia-noite são recortados por dia e não duplicam linhas", () => {
  const hours = [8, 9, 10, 11, 12, 13, 14].map((hour) => ({
    hour,
    breakBefore: false,
  }));
  expect(
    slotSpans(hours, [{ start: 480, end: 750, blocks: true }]).map((c) => [
      c.hour,
      c.span,
    ]),
  ).toEqual([
    [8, 5],
    [13, 1],
    [14, 1],
  ]);
  const list = monitorItems(
    "2030-05-20",
    null,
    [],
    [],
    [
      {
        id: 1,
        starts_at: "2030-05-19T15:00:00",
        ends_at: "2030-05-21T12:30:00",
      },
    ],
  );
  expect(list.filter((i) => i.kind === "absence")).toEqual([
    { kind: "absence", id: 1, label: "00:00 · 24:00" },
  ]);
  expect(list.some((i) => i.kind === "free")).toBe(false);
});
