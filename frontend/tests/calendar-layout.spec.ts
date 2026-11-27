import { test, expect, type Page } from "@playwright/test";
import { entriesByDay } from "../src/calendarEntries";
import type { Appointment } from "../src/types";
import type { Reservation } from "../src/calendarBlocks";
test.use({ baseURL: "http://127.0.0.1:8021" });
const artifacts = "../.runtime/web-messages-20261021";

test("ordenação usa instantes e preserva dados e desempate estável", () => {
  const jobs = [
    { id: 1, starts_at: "2030-05-20T09:00:00-03:00" },
  ] as Appointment[];
  const reservations = [
    { id: 2, starts_at: "2030-05-20T11:30:00Z" },
  ] as Reservation[];
  const list = entriesByDay(jobs, reservations).get("2030-05-20")!;
  expect(list.map((entry) => entry.kind)).toEqual([
    "reservation",
    "appointment",
  ]);
  expect(jobs[0].starts_at).toBe("2030-05-20T09:00:00-03:00");
});
async function fixtures(page: Page, theme: string) {
  await page.route("**/api/dispatch-notices/", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route("**/api/team-messages/alerts/", (route) =>
    route.fulfill({ json: { results: [], has_more: false } }),
  );
  await page.goto("/?date=2030-05-20");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const tech = boot.directory.find((row: any) => row.name === "Android QA");
  const originals = await (
    await page.request.get("/api/appointments/?start=2030-01-01&end=2031-01-01")
  ).json();
  const sample =
    originals[0] ||
    (await (await page.request.get("/api/appointments/")).json())[0];
  const detail = await (
    await page.request.get(`/api/appointments/${sample.id}/`)
  ).json();
  const makeJob = (id: number, day: string, hour: number) => ({
    ...detail,
    id,
    identifier: `QAlayout${id}`,
    version: 1,
    status: "scheduled",
    client_name: `Cliente ${id} com nome longo para conferir leitura na agenda`,
    client_code: `QA${id}`,
    client_address: "Rua de teste, 123 — Centro",
    technician: tech.id,
    technician_name: tech.name,
    technician_color: tech.color,
    starts_at: `${day}T${hour.toString().padStart(2, "0")}:00:00-03:00`,
    ends_at: `${day}T${(hour + 1).toString().padStart(2, "0")}:00:00-03:00`,
    client_business_hours_enabled: false,
    service_name: "Serviço QA",
    description: "Conferir equipamento e registrar a execução",
    creator_name: "Administrador QA",
    price: "0.00",
    attachment_count: 0,
    work_started_at: null,
    completed_at: null,
  });
  const jobs = [
    ...Array.from({ length: 7 }, (_, index) =>
      makeJob(999880 + index, "2030-05-20", 9 + index),
    ),
    makeJob(999890, "2030-05-26", 8),
  ];
  const reservations = ["08:30", "09:30"].map((hour, i) => ({
    id: 999880 + i,
    version: 1,
    technician: tech.id,
    technician_name: tech.name,
    created_by: boot.user.id,
    creator_name: "Administrador QA",
    created_at: "2030-05-19T10:00:00-03:00",
    starts_at: `2030-05-20T${hour}:00-03:00`,
    ends_at: `2030-05-20T${hour === "08:30" ? "08:45" : "09:45"}:00-03:00`,
    note: i ? "Reservado para retorno" : "Pegar Montana",
  }));
  await page.route("**/api/appointments/?**", (route) =>
    route.fulfill({ json: jobs }),
  );
  await page.route("**/api/calendar-blocks/?**", (route) =>
    route.fulfill({ json: { reservations, absences: [] } }),
  );
  for (const job of jobs)
    await page.route(`**/api/appointments/${job.id}/`, (route) =>
      route.fulfill({ json: job }),
    );
  await page.evaluate(
    (value) => localStorage.setItem("agenda-theme", value),
    theme,
  );
  await page.reload();
  await page.getByLabel("Auto · 7s").uncheck();
  return { jobs, reservations };
}
for (const theme of ["light", "dark"]) {
  test(`semana e mês: reservas, domingo compacto e horários ocultos (${theme})`, async ({
    page,
  }) => {
    test.setTimeout(60000);
    const { jobs } = await fixtures(page, theme);
    await page.getByRole("button", { name: "Semana", exact: true }).click();
    const monday = page.locator(".week-day").first();
    const sequence = await monday
      .locator(".week-events > .appointment, .week-events > .reservation-card")
      .evaluateAll((nodes) =>
        nodes.map((node) =>
          node.querySelector("time")?.getAttribute("datetime"),
        ),
      );
    expect(sequence.map((value) => new Date(value!).getTime())).toEqual(
      [...sequence]
        .map((value) => new Date(value!).getTime())
        .sort((a, b) => a - b),
    );
    await expect(
      monday
        .locator(".week-events")
        .locator(":scope > button, :scope > article")
        .first(),
    ).toContainText("Pegar Montana");
    const weekFont = await monday
      .locator(".event-client")
      .first()
      .evaluate((node) => getComputedStyle(node).fontSize);
    await expect(monday.locator(".event-client").first()).not.toContainText("QA999880");
    const technicianClockColor = await monday.locator(".appointment .event-clock").first().evaluate(el => getComputedStyle(el).color);
    await expect(monday.locator(".reservation-card .event-start").first()).toHaveCSS("color", technicianClockColor);
    expect(
      (await monday.locator(":scope > header").boundingBox())!.height,
    ).toBeLessThan(48);
    const sunday = page.locator(".week-day.is-sun");
    expect((await sunday.boundingBox())!.width).toBeLessThan(
      (await monday.boundingBox())!.width * 0.7,
    );
    await expect(sunday).not.toContainText("Agenda livre");
    await expect(sunday.locator(".add-slot")).toHaveText("");
    await expect(sunday.locator(".sunday-event")).toHaveText("08:00–09:00");
    expect(
      await sunday
        .locator(":scope > header")
        .evaluate((node) => getComputedStyle(node).backgroundImage),
    ).toBe("none");
    expect(
      await sunday
        .locator(".week-events")
        .evaluate((node) => getComputedStyle(node).backgroundImage),
    ).toBe("none");
    await page.screenshot({
      path: `${artifacts}/week-${theme}.png`,
      fullPage: true,
    });
    await monday
      .locator(".appointment")
      .first()
      .dragTo(sunday.locator(".appointment"));
    const swap = page.getByRole("dialog", {
      name: "Trocar atendimentos",
      exact: true,
    });
    await expect(swap).toBeVisible();
    await swap.getByRole("button", { name: "Cancelar", exact: true }).click();
    await sunday.locator(".event-open").click();
    await expect(
      page.getByRole("heading", {
        name: `Atendimento #${jobs.at(-1)!.identifier}`,
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Fechar painel", exact: true })
      .click();
    await page.getByRole("button", { name: "Mês", exact: true }).click();
    const cell = page.locator(".month-cell").filter({
      has: page.getByRole("button", {
        name: "Agendar 2030-05-20",
        exact: true,
      }),
    });
    await expect(cell.locator(".event-client").first()).toHaveCSS("font-size", weekFont);
    await expect(cell.locator(".reservation-card").first()).toContainText(
      "Pegar Montana",
    );
    const more = cell.locator(".more-events");
    const popup = page.getByRole("region", {
      name: "Todos os horários de 20 de maio",
      exact: true,
    });
    await more.hover();
    await page.waitForTimeout(500);
    await expect(popup).toHaveCount(0);
    await expect(popup).toBeVisible();
    await popup.hover();
    await expect(popup.locator(".appointment")).toHaveCount(7);
    await expect(popup.locator(".reservation-card")).toHaveCount(2);
    const hidden = popup.locator(".appointment").first();
    await hidden.hover({ position: { x: 200, y: 8 } });
    const preview = page.getByRole("tooltip", {
      name: `Resumo do atendimento #${jobs[0].identifier}`,
      exact: true,
    });
    await expect(preview).toBeVisible();
    await preview.hover();
    await page.waitForTimeout(400);
    await expect(popup).toBeVisible();
    await expect(preview).toBeVisible();
    await page.screenshot({
      path: `${artifacts}/month-overflow-${theme}.png`,
      fullPage: false,
    });
    await hidden.locator(".event-open").click();
    await expect(
      page.getByRole("heading", {
        name: `Atendimento #${jobs[0].identifier}`,
        exact: true,
      }),
    ).toBeVisible();
    await expect(popup).toHaveCount(0);
    await page
      .getByRole("button", { name: "Fechar painel", exact: true })
      .click();
    await more.focus();
    await more.press("ArrowDown");
    await expect(popup).toBeVisible();
    await expect(popup.locator(".reservation-card").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(popup).toHaveCount(0);
    await expect(more).toBeFocused();
    await more.click();
    await expect(cell.locator(".appointment")).toHaveCount(7);
    await expect(cell.locator(".reservation-card")).toHaveCount(2);
    await expect(
      page.getByRole("button", { name: "Mês", exact: true }),
    ).toHaveClass(/active/);
    await expect(more).toHaveText("Recolher");
    await more.click();
    await expect(cell.locator(".appointment")).toHaveCount(3);
    const selectedDate = await page
      .getByLabel("Ir para data", { exact: true })
      .inputValue();
    await page
      .getByRole("button", {
        name: "Expandir atendimentos da agenda",
        exact: true,
      })
      .click();
    await expect(cell.locator(".appointment")).toHaveCount(7);
    await expect(page.getByLabel("Ir para data", { exact: true })).toHaveValue(
      selectedDate,
    );
    await page.reload();
    await expect(cell.locator(".appointment")).toHaveCount(7);
    await expect(
      page.getByRole("button", {
        name: "Recolher atendimentos da agenda",
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    await page
      .getByRole("button", {
        name: "Recolher atendimentos da agenda",
        exact: true,
      })
      .click();
    await expect(cell.locator(".appointment")).toHaveCount(3);
    await more.click();
    await page.reload();
    await expect(cell.locator(".appointment")).toHaveCount(7);
    const statusDot = cell.locator(".event-status-dot").first();
    await expect(statusDot).toBeVisible();
    expect(await statusDot.evaluate((el) => parseFloat(getComputedStyle(el).width))).toBeCloseTo(parseFloat(weekFont), 1);
  });
}
