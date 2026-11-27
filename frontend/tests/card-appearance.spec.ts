import { test, expect } from "@playwright/test";
import { isAppointmentOverdue } from "../src/cardAppearance";

test.use({ baseURL: "http://127.0.0.1:8021" });

test("only an unstarted scheduled appointment becomes overdue", () => {
  const now = Date.parse("2029-12-17T11:00:00-03:00");
  const job = {
    status: "scheduled",
    starts_at: "2029-12-17T10:00:00-03:00",
    work_started_at: null,
  };
  expect(isAppointmentOverdue(job, now)).toBe(true);
  expect(
    isAppointmentOverdue(
      { ...job, starts_at: "2029-12-17T11:00:00-03:00" },
      now,
    ),
  ).toBe(false);
  expect(
    isAppointmentOverdue(
      { ...job, starts_at: "2029-12-17T12:00:00-03:00" },
      now,
    ),
  ).toBe(false);
  expect(
    isAppointmentOverdue({ ...job, work_started_at: job.starts_at }, now),
  ).toBe(false);
  for (const status of [
    "traveling",
    "working",
    "paused",
    "completed",
    "cancelled",
  ])
    expect(isAppointmentOverdue({ ...job, status }, now)).toBe(false);
});

for (const theme of ["light", "dark"]) {
  test(`card borders and clock size in every calendar view (${theme})`, async ({
    page,
  }) => {
    await page.clock.install({ time: new Date("2029-12-17T11:00:00-03:00") });
    await page.goto("/?date=2029-12-17");
    await page.evaluate(
      (value) => localStorage.setItem("agenda-theme", value),
      theme,
    );
    await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
    await page
      .getByLabel("Senha", { exact: true })
      .fill("QA-only-admin-439482!");
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page.locator(".day-board")).toBeVisible();
    const boot = await (await page.request.get("/api/bootstrap/")).json();
    const tech = boot.directory.find((t: any) => t.name === "Android QA");
    const states = [
      "scheduled",
      "traveling",
      "working",
      "completed",
      "cancelled",
      "paused",
      "scheduled",
    ];
    const rows = states.map((status, i) => ({
      id: 990300 + i,
      identifier: `QA${i}`,
      version: 1,
      status,
      client_name: `Cliente visual ${i}`,
      client_code: "000123",
      client_address: "Rua QA, 20",
      client_business_hours_enabled: true,
      client_business_hours: {
        "0": [{ open: "09:00", close: "17:00", on_call: false }],
      },
      technician: tech.id,
      technician_name: tech.name,
      technician_color: tech.color,
      technician_is_extra: false,
      starts_at: `2029-12-17T${String(8 + i).padStart(2, "0")}:00:00-03:00`,
      ends_at: `2029-12-17T${String(9 + i).padStart(2, "0")}:00:00-03:00`,
      work_started_at:
        status === "working" || status === "completed"
          ? "2029-12-17T10:00:00-03:00"
          : null,
      completed_at: status === "completed" ? "2029-12-17T10:30:00-03:00" : null,
      service_minutes: 30,
      occupied_until: `2029-12-17T${String(9 + i).padStart(2, "0")}:00:00-03:00`,
      service_name: "Serviço QA",
      creator_name: "QA",
      attachment_count: 0,
      price: "0.00",
      vehicle: null,
    }));
    await page.route("**/api/appointments/?**", (route) =>
      route.fulfill({ json: rows }),
    );
    await page.reload();
    for (const view of ["Dia", "Semana", "Mês"]) {
      await page.getByRole("button", { name: view, exact: true }).click();
      for (let i = 0; i < (view === "Mês" ? 3 : rows.length); i++) {
        const card = page
          .locator(".appointment")
          .filter({
            has: page.getByRole("button", {
              name: `Abrir atendimento #QA${i}: Cliente visual ${i}`,
              exact: true,
            }),
          });
        if (rows[i].status === "cancelled") {
          await expect(card).toHaveCount(0);
          continue;
        }
        await expect(card).toBeVisible();
        const appearance = await card.evaluate((el) => {
          const styles = getComputedStyle(el);
          const icon = el.querySelector(".business-hours-trigger svg");
          return {
            borders: [
              styles.borderTopColor,
              styles.borderRightColor,
              styles.borderBottomColor,
              styles.borderLeftColor,
            ],
            shadow: styles.boxShadow,
            clock: icon ? icon.getBoundingClientRect().width : 0,
            label: parseFloat(
              getComputedStyle(el.querySelector(".event-client")!).fontSize,
            ),
            late: el.classList.contains("is-overdue"),
          };
        });
        if (view === "Dia") expect(appearance.clock).toBe(appearance.label);
        else expect(appearance.clock).toBe(0);
        expect(appearance.late).toBe(i === 0);
        if (i < 3) {
          const color = [
            "rgb(239, 83, 80)",
            "rgb(242, 140, 40)",
            "rgb(56, 189, 248)",
          ][i];
          expect(appearance.borders).toEqual([color, color, color, color]);
          expect(appearance.shadow).toContain("inset");
          await card.hover();
          expect(
            await card.evaluate((el) => getComputedStyle(el).boxShadow),
          ).toContain("inset");
        }
      }
      await page.screenshot({
        path: test.info().outputPath(`${theme}-${view}.png`),
        fullPage: true,
      });
    }
    await page.getByRole("button", { name: "Dia", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 720 });
    const card = page.locator(".appointment.is-overdue");
    await expect(card).toBeVisible();
    expect(
      await card
        .locator(".business-hours-trigger svg")
        .evaluate((el) => el.getBoundingClientRect().width),
    ).toBe(
      await card
        .locator(".event-client")
        .evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
    );
  });
}
