import { test, expect } from "@playwright/test";
import { dayPlacement } from "../src/dayPlacement";
import { dayHourRows, dayWorkPeriods, workRowWindow } from "../src/schedule";
import { slotSpans } from "../src/daySpan";
import { setup } from "./agenda118-helpers";
test.use({ baseURL: "http://127.0.0.1:8021" });
const day = "2030-05-20";
const hours = {
  agenda_hours: {
    "0": [
      { open: "09:00", close: "12:00", on_call: false },
      { open: "14:00", close: "18:00", on_call: false },
    ],
    "1": [{ open: "09:00", close: "18:00", on_call: false }],
  },
};
const overnight = {
  starts_at: `${day}T16:57:40-03:00`,
  ends_at: "2030-05-21T09:03:36-03:00",
};
test("intervalos de dias diferentes ocupam uma linha sem alterar os horários registrados", () => {
  for (const [date, item] of [
    [day, overnight],
    ["2030-05-21", overnight],
    [
      day,
      {
        starts_at: `${day}T16:59:59-03:00`,
        ends_at: "2030-05-21T09:00:00-03:00",
      },
    ],
    [
      day,
      {
        starts_at: "2030-05-19T09:00:00-03:00",
        ends_at: "2030-05-22T09:00:00-03:00",
      },
    ],
  ] as const) {
    const before = JSON.stringify(item),
      layout = dayPlacement(date, item, 540)!;
    expect(layout.crossesDay).toBe(true);
    const rows = dayHourRows(date, hours, [layout]);
    const base = +new Date(`${date}T00:00:00`);
    const cells = slotSpans(rows, [
      {
        start: (+new Date(layout.starts_at) - base) / 60000,
        end: (+new Date(layout.ends_at) - base) / 60000,
        blocks: true,
      },
    ]);
    expect(cells.every((cell) => cell.span === 1)).toBe(true);
    expect(JSON.stringify(item)).toBe(before);
  }
  expect(
    dayHourRows(day, hours, [dayPlacement(day, overnight)!]).map(
      (row) => row.hour,
    ),
  ).toEqual([9, 10, 11, 14, 15, 16, 17]);
  const midnight = {
    starts_at: `${day}T23:59:59-03:00`,
    ends_at: "2030-05-21T00:00:00-03:00",
  };
  expect(dayPlacement("2030-05-21", midnight)).toBeNull();
  expect(dayPlacement(day, midnight)?.crossesDay).toBe(true);
  const same = {
    starts_at: `${day}T09:00:00-03:00`,
    ends_at: `${day}T12:00:00-03:00`,
  };
  expect(dayPlacement(day, same)).toEqual({ ...same, crossesDay: false });
});
test("somente expediente real oferece horários, inclusive períodos parciais e madrugada configurada", () => {
  const partial = [
    { open: "09:30", close: "12:15" },
    { open: "14:30", close: "17:45" },
  ];
  expect(workRowWindow(partial, 540)).toEqual({ start: 570, end: 600 });
  expect(workRowWindow(partial, 720)).toEqual({ start: 720, end: 735 });
  expect(workRowWindow(partial, 735, 780)).toBeNull();
  expect(workRowWindow(partial, 1080)).toBeNull();
  expect(
    dayWorkPeriods("2030-05-21", {
      agenda_hours: {
        "0": [{ open: "22:00", close: "02:00", on_call: false }],
      },
    }),
  ).toEqual([{ open: "00:00", close: "02:00" }]);
});
for (const theme of ["light", "dark"])
  test(`grade compacta entre dias, colunas simétricas e horário extra sem falsa disponibilidade ${theme}`, async ({
    page,
  }, info) => {
    const { boot, person, job } = await setup(page);
    const other = boot.directory.find(
      (x: any) =>
        x.is_technician && !x.is_extra_technician && x.id !== person.id,
    );
    expect(other).toBeTruthy();
    person.name = "Diogo QA";
    other.name = "Elias QA";
    const base = {
      ...job,
      status: "completed",
      partner_ids: [],
      partner_names: [],
    };
    let jobs = [
      {
        ...base,
        id: 991901,
        identifier: "DAY119A",
        client_name: "Atendimento da coluna esquerda",
        starts_at: `${day}T09:00:00-03:00`,
        ends_at: `${day}T11:00:00-03:00`,
        work_started_at: `${day}T09:00:00-03:00`,
        completed_at: `${day}T10:24:00-03:00`,
      },
      ...[1, 2].map((n) => ({
        ...base,
        id: 991901 + n,
        identifier: `DAY119N${n}`,
        client_name: `Registro entre dias ${n}`,
        technician: other.id,
        technician_name: other.name,
        starts_at: `${day}T16:00:00-03:00`,
        ends_at: `${day}T17:00:00-03:00`,
        work_started_at: `${day}T16:${n === 1 ? "57" : "58"}:40-03:00`,
        completed_at: "2030-05-21T09:03:36-03:00",
      })),
    ];
    await page.route("**/api/bootstrap/", (r) =>
      r.fulfill({
        json: {
          ...boot,
          directory: [person, other],
          user:{...boot.user,read_only:false,capabilities:{...boot.user.capabilities,create_appointments:true,reserve_slots:true}},
          company: { ...boot.company, ...hours },
        },
      }),
    );
    await page.route("**/api/appointments/?**", (r) =>
      r.fulfill({ json: jobs }),
    );
    await page.evaluate((t) => localStorage.setItem("agenda-theme", t), theme);
    await page.reload();
    await expect(page.locator(".technician-day")).toHaveCount(2);
    const left = page.locator(".technician-day").first(),
      right = page.locator(".technician-day").nth(1);
    const night = right.locator('.schedule-cell[data-slot-hour="16:00"]');
    await expect(night.locator(".appointment")).toHaveCount(2);
    await expect(night).not.toHaveClass(/span-rows/);
    expect(
      (await night.locator(".appointment").first().boundingBox())!.height,
    ).toBeLessThan(40);
    for (const hour of ["18", "19", "20", "21", "22", "23"])
      await expect(
        page.locator(`.schedule-cell[data-slot-hour="${hour}:00"]`),
      ).toHaveCount(0);
    await expect(
      left.locator('.schedule-cell[data-slot-hour="09:00"]'),
    ).toHaveClass(/span-rows/);
    jobs = [
      ...jobs,
      {
        ...base,
        id: 991910,
        identifier: "DAY119OUT",
        client_name: "Registro real fora do expediente",
        technician: other.id,
        technician_name: other.name,
        status: "scheduled",
        starts_at: `${day}T20:15:00-03:00`,
        ends_at: `${day}T21:15:00-03:00`,
        work_started_at: null,
        completed_at: null,
      },
    ];
    await page.reload();
    await expect(
      right.getByRole("button", {
        name: "Abrir atendimento #DAY119OUT: Registro real fora do expediente",
      }),
    ).toBeVisible();
    const blank = left.locator('.schedule-cell[data-slot-hour="20:00"]');
    await expect(blank).toHaveAttribute("data-outside-work", "true");
    await expect(
      blank.locator(".slot-time,.schedule-slot-head > span,.appointment"),
    ).toHaveCount(0);
    await expect(blank).toHaveText("");
    await blank.click({ button: "right" });
    await expect(
      page.getByRole("menuitem", { name: /Reservar este horário/ }),
    ).toHaveCount(0);
    const leftBox = await blank.boundingBox(),
      rightBox = await right
        .locator('.schedule-cell[data-slot-hour="20:00"]')
        .boundingBox();
    expect(Math.abs(leftBox!.y - rightBox!.y)).toBeLessThan(1);
    await page.screenshot({
      path: info.outputPath(`day119-${theme}.png`),
      fullPage: true,
    });
    jobs = [
      ...jobs,
      {
        ...base,
        id: 991911,
        identifier: "DAY119LONG",
        client_name: "Bloco longo legítimo",
        technician: other.id,
        technician_name: other.name,
        status: "scheduled",
        starts_at: `${day}T16:10:00-03:00`,
        ends_at: `${day}T18:00:00-03:00`,
        work_started_at: null,
        completed_at: null,
      },
    ];
    await page.reload();
    await expect(
      right.locator('.schedule-cell[data-slot-hour="16:00"]'),
    ).toHaveClass(/span-rows/);
    for (const box of await right
      .locator(".schedule-event.is-multiday .appointment")
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getBoundingClientRect().height),
      ))
      expect(box).toBeLessThan(40);
  });
test('a grade oferece 09:30 quando a empresa abre às 09:30',async({page})=>{
 const {boot,person}=await setup(page);await page.route('**/api/bootstrap/',r=>r.fulfill({json:{...boot,directory:[person],user:{...boot.user,read_only:false,capabilities:{...boot.user.capabilities,create_appointments:true,reserve_slots:true}},company:{...boot.company,agenda_hours:{'0':[{open:'09:30',close:'12:15',on_call:false}]}}}}));await page.route('**/api/appointments/?**',r=>r.fulfill({json:[]}));await page.reload();const row=page.locator('.schedule-cell[data-slot-hour="09:00"]');await expect(row.getByRole('button',{name:new RegExp('Agendar .*09:30')})).toBeVisible();await expect(row.getByRole('button',{name:new RegExp('Agendar .*09:00')})).toHaveCount(0);await row.getByRole('button',{name:new RegExp('Agendar .*09:30')}).click();await expect(page.getByRole('dialog',{name:'Novo atendimento',exact:true})).toBeVisible();await expect(page.getByLabel('Horário de início',{exact:true})).toHaveValue('09:30');
});
test('abrir um card leve consulta os detalhes completos do atendimento',async({page})=>{
 const {job}=await setup(page);let reads=0;const {events,...summary}=job;await page.route('**/api/appointments/?**',r=>r.fulfill({json:[summary]}));await page.route('**/api/appointments/999117/',r=>{reads++;return r.fulfill({json:{...job,events:events||[]}});});await page.route('**/api/appointments/999117/attachments/',r=>r.fulfill({json:[]}));await page.reload();await page.getByRole('button',{name:'Abrir atendimento #QA117: Cliente verificado QA117',exact:true}).click();await expect(page.getByRole('dialog')).toBeVisible();expect(reads).toBe(1);
});
