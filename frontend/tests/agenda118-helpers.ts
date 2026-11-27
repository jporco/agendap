import { expect, type Page } from "@playwright/test";
const base = {
  starts_at: "2030-05-20T09:00:00-03:00",
  ends_at: "2030-05-20T10:00:00-03:00",
  status: "completed",
  work_started_at: "2030-05-20T09:10:00-03:00",
  completed_at: "2030-05-20T10:10:00-03:00",
};
export async function setup(page: Page, readonly = false, loadFixture = true) {
  await page.route("**/api/team-messages/alerts/", (r) =>
    r.fulfill({ json: { results: [] } }),
  );
  await page.route("**/api/dispatch-notices/", (r) => r.fulfill({ json: [] }));
  await page.goto("/?date=2030-05-20");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const person = boot.directory.find(
    (x: any) => x.is_technician && !x.is_extra_technician,
  );
  const job = {
    ...(await (await page.request.get("/api/appointments/")).json())[0],
    ...base,
    id: 999117,
    identifier: "QA117",
    technician: person.id,
    technician_name: person.name,
    partner_ids: [],
    partner_names: [],
    client_name: "Cliente verificado QA117",
    client_code: "QA117",
    work_started_at: "2030-05-20T09:16:00-03:00",
    attachment_count: 0,
    device_status: {},
    sync_issues: [],
  };
  if (!loadFixture) return { boot, person, job };
  await page.route("**/api/bootstrap/", (r) =>
    r.fulfill({
      json: {
        ...boot,
        directory: [person],
        user: {
          ...boot.user,
          read_only: readonly,
          capabilities: {
            ...boot.user.capabilities,
            reserve_slots: true,
            create_appointments: true,
            receive_dispatch_notices: true,
          },
        },
        company: {
          ...boot.company,
          agenda_hours: {
            "0": [{ open: "08:00", close: "18:00", on_call: false }],
          },
        },
      },
    }),
  );
  const appointments = [
    job,
    {
      ...job,
      id: 999118,
      identifier: "QA118",
      client_name: "Tolerância QA118",
      starts_at: "2030-05-20T11:00:00-03:00",
      ends_at: "2030-05-20T12:00:00-03:00",
      work_started_at: "2030-05-20T11:10:00-03:00",
      completed_at: "2030-05-20T12:10:00-03:00",
    },
  ];
  await page.route("**/api/appointments/?**", (r) => {
    const query = new URL(r.request().url()).searchParams;
    return r.fulfill({
      json:
        query.get("with_blocks") === "1"
          ? {
              appointments,
              blocks: { reservations: [], absences: [], holidays: [] },
            }
          : appointments,
    });
  });
  await page.route("**/api/agenda-overview/", (r) =>
    r.fulfill({
      json: {
        scheduled: { total: 3, days: ["2030-05-21", "2030-05-22"] },
        open: { total: 2, days: ["2030-05-19", "2030-05-20"] },
      },
    }),
  );
  await page.route("**/api/calendar-blocks/?**", (r) =>
    r.fulfill({ json: { reservations: [], absences: [] } }),
  );
  await page.route("**/api/booking-drafts/", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/agenda-activity/", (r) => r.fulfill({ json: [] }));
  await page.reload();
  await expect(page.locator(".day-board")).toBeVisible();
  await page.getByLabel("Atualização automática da agenda").uncheck();
  return { boot, person, job };
}
