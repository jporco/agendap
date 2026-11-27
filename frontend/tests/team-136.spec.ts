import { test, expect, type Page } from "@playwright/test";
import {
  absenceIntervals,
  newAbsencePlan,
  absenceShiftPeriods,
} from "../src/team/absenceForm";
import { absenceEditPlan } from "../src/team/absenceEditPlan";
import { absencePeriod } from "../src/team/absencePeriod";

const fixture = "/tests/fixtures/team-136.html";
const hours = {
  agenda_hours: {
    "0": [
      { open: "08:30", close: "12:00", on_call: false },
      { open: "13:30", close: "18:00", on_call: false },
    ],
    "1": [{ open: "14:00", close: "18:00", on_call: false }],
  },
};
test("intervalos exclusivos, datas inclusivas, repetição e turnos reais", () => {
  const days = absenceIntervals(
    { mode: "days", start: "2030-05-20", end: "2030-05-22" },
    hours,
  );
  expect(days).toEqual([
    {
      starts_at: "2030-05-20T03:00:00.000Z",
      ends_at: "2030-05-23T03:00:00.000Z",
    },
  ]);
  expect(absencePeriod(days[0])).toBe("20/05/2030 — 22/05/2030");
  expect(
    absenceIntervals(
      {
        mode: "hours",
        start: "2030-05-20",
        end: "2030-05-21",
        from: "22:00",
        to: "02:00",
      },
      hours,
    )[0].ends_at,
  ).toBe("2030-05-21T05:00:00.000Z");
  expect(
    absenceIntervals(
      {
        mode: "weekly",
        start: "2030-05-20",
        end: "2030-05-27",
        days: [1],
        from: "09:00",
        to: "10:00",
        wholeDay: false,
      },
      hours,
    ),
  ).toHaveLength(2);
  expect(absenceShiftPeriods("2030-05-20", hours, "afternoon")).toEqual([
    { open: "13:30", close: "18:00" },
  ]);
  expect(absenceShiftPeriods("2030-05-21", hours, "morning")).toEqual([]);
  expect(absenceShiftPeriods("2030-05-21", hours, "afternoon")).toEqual([
    { open: "14:00", close: "18:00" },
  ]);
  expect(newAbsencePlan("days", "2030-05-20")).toEqual({
    mode: "days",
    start: "2030-05-20",
    end: "2030-05-20",
  });
  expect(() =>
    absenceIntervals(
      { mode: "days", start: "2030-02-30", end: "2030-03-01" },
      hours,
    ),
  ).toThrow("data válida");
  expect(() =>
    absenceIntervals(
      {
        mode: "hours",
        start: "2030-05-20",
        end: "2030-05-20",
        from: "10:00",
        to: "09:00",
      },
      hours,
    ),
  ).toThrow("fim deve ser depois");
  expect(() =>
    absenceIntervals(
      {
        mode: "weekly",
        start: "2030-05-20",
        end: "2030-05-20",
        days: [],
        from: "09:00",
        to: "10:00",
        wholeDay: true,
      },
      hours,
    ),
  ).toThrow("Marque ao menos");
});
async function mock(page: Page) {
  await page.route("**/api/absences/", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/mobile/app-version/", (route) =>
    route.fulfill({ json: { available: true, version_name: "1.0.0" } }),
  );
}
test("lista compacta, busca por digitação, detalhe completo e abas por teclado", async ({
  page,
}) => {
  await mock(page);
  await page.goto(fixture);
  await expect(
    page.getByRole("heading", { name: "Equipe", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Detalhes de/ })).toHaveCount(
    2,
  );
  await expect(page.getByText("Último contato", { exact: true })).toHaveCount(
    0,
  );
  await page.keyboard.type("alvaro");
  await expect(page.getByRole("button", { name: /^Detalhes de/ })).toHaveCount(
    1,
  );
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: "Detalhes de Álvaro Técnico" })
    .click();
  await expect(page.getByText("Último contato", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ver no mapa" })).toHaveAttribute(
    "href",
    /-23.5,-46.6/,
  );
  await expect(
    page.getByRole("button", { name: "Histórico de localização" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Abrir atendimento" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-opened", "12");
  await page.getByRole("button", { name: "Voltar à equipe" }).click();
  await page.getByRole("tab", { name: "Equipe", exact: true }).focus();
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: "Aplicativo" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page
    .getByRole("button", { name: "Baixar aplicativo", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toContainText("Versão 1.0.0");
});
test("atalho seleciona técnico e tipo; troca de modo descarta campos incompatíveis", async ({
  page,
}) => {
  await mock(page);
  let payload: any;
  await page.route("**/api/absences/", async (route) => {
    if (route.request().method() === "POST")
      payload = route.request().postDataJSON();
    await route.fulfill({ json: [] });
  });
  await page.goto(fixture);
  await page.getByRole("button", { name: "Férias de Bia Impressoras" }).click();
  await expect(page.getByLabel("Data de início", { exact: true })).toHaveCount(
    0,
  );
  await page.getByLabel("Modo", { exact: true }).selectOption("weekly");
  await expect(page.getByLabel("Técnico", { exact: true })).toHaveValue("2");
  await expect(page.getByLabel("Tipo", { exact: true })).toHaveValue(
    "vacation",
  );
  await page
    .getByLabel("Período em cada dia selecionado")
    .selectOption("hours");
  await page.getByLabel("Hora de início", { exact: true }).fill("17:00");
  await page.getByLabel("Modo", { exact: true }).selectOption("days");
  await expect(page.getByLabel("Hora de início", { exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByRole("group", { name: "Dias da semana" })).toHaveCount(
    0,
  );
  await page.getByLabel("Data de início", { exact: true }).fill("2030-05-20");
  await page
    .getByLabel("Data de fim (inclusive)", { exact: true })
    .fill("2030-05-22");
  await page.getByLabel("Observação", { exact: true }).fill("Férias anuais");
  await page.getByRole("button", { name: "Registrar período" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-changed", "true");
  expect(payload).toEqual({
    technician: 2,
    kind: "vacation",
    note: "Férias anuais",
    intervals: [
      {
        starts_at: "2030-05-20T03:00:00.000Z",
        ends_at: "2030-05-23T03:00:00.000Z",
      },
    ],
  });
});
test("sem permissão não oferece gestão nem consulta endpoint administrativo", async ({
  page,
}) => {
  let calls = 0;
  await page.route("**/api/absences/", (route) => {
    calls++;
    return route.fulfill({ json: [] });
  });
  await page.goto(`${fixture}?readonly`);
  await expect(page.getByRole("button", { name: /^Detalhes de/ })).toHaveCount(
    2,
  );
  await expect(
    page.getByRole("tab", { name: "Indisponibilidades / férias" }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Férias de/ })).toHaveCount(0);
  expect(calls).toBe(0);
});
test("turno envia somente o expediente real do dia e mantém formulário em falha", async ({
  page,
}, testInfo) => {
  let payload: any;
  await page.route("**/api/absences/", async (route) => {
    if (route.request().method() === "POST") {
      payload = route.request().postDataJSON();
      await route.fulfill({
        status: 409,
        json: { detail: "Já existe indisponibilidade nesse período." },
      });
    } else await route.fulfill({ json: [] });
  });
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.goto(`${fixture}?theme=dark`);
  await page
    .getByRole("button", { name: "Indisponibilidade de Álvaro Técnico" })
    .click();
  await page.getByLabel("Modo", { exact: true }).selectOption("shift");
  await page.getByLabel("Dia", { exact: true }).fill("2030-05-20");
  await page.getByLabel("Turno", { exact: true }).selectOption("afternoon");
  await page.getByLabel("Observação", { exact: true }).fill("Consulta");
  await page.getByRole("button", { name: "Registrar período" }).click();
  await expect(
    page.getByText("Já existe indisponibilidade nesse período.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByLabel("Observação", { exact: true })).toHaveValue(
    "Consulta",
  );
  expect(payload.intervals).toEqual([
    {
      starts_at: "2030-05-20T16:30:00.000Z",
      ends_at: "2030-05-20T21:00:00.000Z",
    },
  ]);
  expect(payload.technician).toBe(1);
  expect(payload.kind).toBe("leave");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("absence-form.png"),
    fullPage: true,
  });
});
test("retirada exige confirmação, permite manter e envia a versão existente", async ({
  page,
}) => {
  let removed: any;
  let rows = [
    {
      id: 42,
      version: 7,
      technician: 1,
      technician_name: "Álvaro Técnico",
      creator_name: "Maria Criadora",
      kind: "leave",
      note: "Consulta",
      starts_at: "2030-05-20T10:00:00-03:00",
      ends_at: "2030-05-20T11:00:00-03:00",
    },
  ];
  await page.route("**/api/absences/", (route) =>
    route.fulfill({ json: rows }),
  );
  await page.route("**/api/absences/42/", (route) => {
    removed = {
      method: route.request().method(),
      payload: route.request().postDataJSON(),
    };
    rows = [];
    return route.fulfill({ status: 204 });
  });
  await page.goto(fixture);
  await page.getByRole("tab", { name: "Indisponibilidades / férias" }).click();
  await page.getByRole("button", { name: "Retirar", exact: true }).click();
  expect(removed).toBeUndefined();
  await page.getByRole("button", { name: "Manter período" }).click();
  expect(removed).toBeUndefined();
  await page.getByRole("button", { name: "Retirar", exact: true }).click();
  await page
    .getByRole("button", { name: "Confirmar retirada", exact: true })
    .click();
  await expect(
    page.getByText("Nenhum período registrado.", { exact: true }),
  ).toBeVisible();
  expect(removed).toEqual({ method: "DELETE", payload: { version: 7 } });
});
test("editar período exige permissão e envia PATCH", async ({ page }) => {
  const seed = {
    id: 42,
    version: 3,
    technician: 1,
    technician_name: "Álvaro Técnico",
    creator_name: "Maria Criadora",
    kind: "leave" as const,
    note: "Consulta",
    starts_at: "2030-05-20T10:00:00-03:00",
    ends_at: "2030-05-20T11:00:00-03:00",
  };
  expect(absenceEditPlan(seed).plan).toEqual({
    mode: "hours",
    start: "2030-05-20",
    end: "2030-05-20",
    from: "10:00",
    to: "11:00",
  });
  let patched: { method: string; payload: Record<string, unknown> } | undefined;
  await page.route("**/api/absences/", (route) =>
    route.fulfill({ json: [seed] }),
  );
  await page.route("**/api/absences/42/", async (route) => {
    patched = {
      method: route.request().method(),
      payload: route.request().postDataJSON(),
    };
    return route.fulfill({
      json: { ...seed, version: 4, note: "Consulta corrigida" },
    });
  });
  await page.goto(fixture);
  await page.getByRole("tab", { name: "Indisponibilidades / férias" }).click();
  await expect(page.getByRole("button", { name: "Editar" })).toHaveCount(0);
  await page.goto(`${fixture}?edit`);
  await page.getByRole("tab", { name: "Indisponibilidades / férias" }).click();
  await page.getByRole("button", { name: "Editar" }).click();
  await page.getByLabel("Observação").fill("Consulta corrigida");
  await page.getByRole("button", { name: "Salvar alteração" }).click();
  await expect.poll(() => patched?.method).toBe("PATCH");
  expect(patched?.payload).toMatchObject({
    version: 3,
    technician: 1,
    kind: "leave",
    note: "Consulta corrigida",
  });
});
for (const theme of ["light", "dark"])
  for (const mobile of [false, true]) {
    test(`layout Equipe ${theme} ${mobile ? "estreito" : "amplo"}`, async ({
      page,
    }, testInfo) => {
      await mock(page);
      await page.setViewportSize({ width: mobile ? 390 : 1440, height: 1000 });
      await page.goto(`${fixture}?theme=${theme}`);
      await expect(
        page.getByRole("button", { name: /^Detalhes de/ }),
      ).toHaveCount(2);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath("team.png"),
        fullPage: true,
      });
    });
  }
for (const theme of ["light", "dark"])
  for (const readonly of [false, true]) {
    test(`monitor ${theme} ${readonly ? "consulta" : "editável"}: duas linhas e preview integral`, async ({
      page,
    }, testInfo) => {
      await page.goto(
        `${fixture}?monitor&theme=${theme}${readonly ? "&readonly" : ""}`,
      );
      const card = page.locator(".monitor-hold");
      await expect(card.locator(".monitor-hold-range")).toHaveText(
        "09:00Reservado10:00",
      );
      await expect(card.locator(".monitor-hold-meta")).toHaveText(
        "Maria Criadora - Descrição - 08:05 - 12 min",
      );
      await expect(card).not.toContainText("Álvaro Técnico");
      await expect(card).not.toContainText("20/05/2030");
      await card.hover();
      await expect(
        page.getByRole("tooltip", { name: "Detalhes da reserva" }),
      ).toContainText(
        "Descrição completa da reserva que deve permanecer no preview",
      );
      await expect(
        page.getByRole("tooltip", { name: "Detalhes da reserva" }),
      ).toContainText("Álvaro Técnico");
      await card.click();
      await expect(page.locator("body")).toHaveAttribute(
        "data-opened",
        "reservation",
      );
      const absence = page
        .locator(".monitor-absence")
        .filter({ hasText: "Indisponível" });
      await expect(absence).toContainText("20/05/2030 · 10:00 — 11:00");
      await expect(absence).toContainText("Consulta médica");
      await expect(absence).not.toContainText("Folga");
      const vacation = page
        .locator(".monitor-absence")
        .filter({ hasText: "Férias" });
      await expect(vacation).toContainText("20/05/2030 — 22/05/2030");
      await expect(vacation).not.toContainText("Observação privada");
      await expect(page.getByTestId("agenda-absence")).toHaveText(
        await absence.innerText(),
      );
      await page.screenshot({
        path: testInfo.outputPath("monitor.png"),
        fullPage: true,
      });
    });
  }
