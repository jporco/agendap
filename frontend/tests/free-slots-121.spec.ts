import { test, expect, type Page } from "@playwright/test";
import { setup } from "./agenda118-helpers";
test.use({ baseURL: "http://127.0.0.1:8021" });
const day = "2030-05-20";
async function fixture(page: Page, readonly = false, theme = "light") {
  const { boot, person, job } = await setup(page, readonly);
  const company = {...boot.company, allow_overlaps: false, agenda_hours: {"0": [
    {open: "09:00", close: "12:00", on_call: false},
    {open: "14:00", close: "18:30", on_call: false},
  ]}};
  const row = (id: number, start: string, end: string) => ({
    ...job, id, identifier: `FREE${id}`, client_name: `Atendimento QA ${id}`,
    starts_at: `${day}T${start}:00-03:00`, ends_at: `${day}T${end}:00-03:00`,
    work_started_at: `${day}T${start}:00-03:00`, completed_at: `${day}T${end}:00-03:00`,
    occupied_until: `${day}T${end}:00-03:00`, service_minutes: 1,
    status: "completed", partner_ids: [], partner_names: [],
  });
  const jobs = [row(991211, "14:50", "14:53"), row(991212, "15:30", "15:32"), row(991213, "18:15", "18:20"), row(991214, "20:15", "20:30")];
  await page.route("**/api/bootstrap/", r => r.fulfill({json: {
    ...boot, company, directory: [person], user: {...boot.user, read_only: readonly,
      capabilities: {...boot.user.capabilities, create_appointments: true, reserve_slots: true}},
  }}));
  await page.route("**/api/appointments/?**", r => r.fulfill({json: jobs}));
  await page.route("**/api/calendar-blocks/?**", r => r.fulfill({json: {reservations: [], absences: []}}));
  await page.route("**/api/fleet/", r => r.fulfill({json: {enabled: false, vehicles: []}}));
  await page.route("**/api/monitor/weather/", r => r.fulfill({json: {available: false}}));
  await page.route("**/api/agenda-activity/", r => r.fulfill({json: []}));
  await page.evaluate(t => {localStorage.setItem("agenda-theme",t);localStorage.setItem("agenda-monitor-theme",t);},theme);
  return {person, jobs};
}
for (const theme of ["light", "dark"]) test(`horários e sobras centralizados com Livre verde e limites reais ${theme}`, async ({page}, info) => {
  const {person} = await fixture(page, false, theme);
  await page.reload();
  const column = page.locator(".technician-day").first();
  const normal = column.locator('[data-slot-hour="11:00"] .schedule-slot-head .slot-time');
  await expect(normal).toHaveText("11:00 - Livre - 12:00");
  for (const [hour, text] of [["14:00","14:53 - Livre - 15:00"],["15:00","15:32 - Livre - 16:00"],["18:00","18:20 - Livre - 18:30"]]) {
    const cell = column.locator(`[data-slot-hour="${hour}"]`), marker = cell.locator(".free-tail .slot-time");
    await expect(marker).toHaveText(text);
    const a = (await cell.boundingBox())!, b = (await marker.boundingBox())!;
    expect(Math.abs(a.x+a.width/2-b.x-b.width/2)).toBeLessThan(2);
    await expect(marker.locator("strong")).toHaveCSS("color", theme === "dark" ? "rgb(61, 220, 132)" : "rgb(18, 138, 82)");
    for (const clock of await marker.locator("time").all()) await expect(clock).toHaveCSS("color", theme === "dark" ? "rgb(61, 220, 132)" : "rgb(18, 138, 82)");
  }
  await expect(column.locator('[data-slot-hour="20:00"] .free-slot-label')).toHaveCount(0);
  await expect(column.locator('[data-slot-hour="20:00"] .appointment')).toHaveCount(1);
  await expect(column.locator('[data-slot-hour="12:00"] .free-slot-label')).toHaveCount(0);
  const a=(await normal.boundingBox())!, b=(await column.locator('[data-slot-hour="11:00"]').boundingBox())!;
  expect(Math.abs(a.x+a.width/2-b.x-b.width/2)).toBeLessThan(2);
  await page.screenshot({path:info.outputPath(`free-slots-${theme}.png`)});
  await column.locator('[data-slot-hour="14:00"] .free-tail .slot-time').click();
  const dialog=page.getByRole("dialog");
  await expect(dialog.getByLabel("Horário de início",{exact:true})).toHaveValue("14:53");
  await expect(dialog.getByRole("combobox",{name:"Técnico responsável",exact:true})).toHaveValue(person.name);
});
for (const readonly of [false, true]) test(`monitor e leitura preservam padrão sem liberar ação indevida ${readonly}`, async ({page}, info) => {
  await fixture(page, readonly);
  await page.reload();
  if (readonly) {
    await expect(page.locator(".slot-time")).toHaveCount(0);
    await expect(page.locator('[data-slot-hour="11:00"] .free-slot-label')).toHaveText("11:00 - Livre - 12:00");
  }
  await page.goto("/monitor");
  await expect(page.locator(".monitor-top")).toBeVisible();
  const date=page.getByRole("textbox",{name:"Data",exact:true});await date.fill("20/05/2030");await date.press("Enter");
  const marker=page.locator(".monitor-free .free-slot-label").filter({hasText:"11:00 - Livre - 12:00"});
  await expect(marker).toHaveCount(1);
  await expect(marker.locator("strong")).toHaveText("Livre");
  const green=await marker.locator("strong").evaluate(e=>getComputedStyle(e).color);
  for (const clock of await marker.locator("time").all()) await expect(clock).toHaveCSS("color",green);
  if(readonly)await expect(page.locator("button.monitor-free")).toHaveCount(0);
  else await expect(page.locator("button.monitor-free")).not.toHaveCount(0);
  await page.screenshot({path:info.outputPath(`monitor-free-${readonly}.png`)});
});
