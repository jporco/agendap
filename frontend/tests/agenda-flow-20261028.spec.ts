import { expect, test, type Page } from "@playwright/test";
import { displayInterval, overlappingIds } from "../src/displayInterval";
import { slotSpans } from "../src/daySpan";
test.use({ baseURL: "http://127.0.0.1:8021" });
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJ1sAAAAASUVORK5CYII=",
  "base64",
);
async function enter(page: Page) {
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
}
async function login(page: Page) {
  await page.route("**/api/dispatch-notices/", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/team-messages/alerts/", (r) =>
    r.fulfill({ json: { results: [], has_more: false } }),
  );
  await page.goto("/?date=2030-05-20&view=day");
  await enter(page);
  await page.getByLabel("Auto · 7s").uncheck();
}
const panel = (page: Page) =>
  page.getByRole("dialog", { name: "Novo atendimento", exact: true });

test("intervalos conectados mantêm a duração, adjacência não é sobreposição e conclusão usa execução real", () => {
  const hours = [9, 10, 11, 12, 14, 15].map((hour) => ({
    hour,
    breakBefore: hour === 14,
  }));
  expect(
    slotSpans(hours, [
      { start: 540, end: 780, blocks: true },
      { start: 870, end: 930, blocks: true },
    ]),
  ).toEqual([
    { hour: 9, span: 4 },
    { hour: 14, span: 2 },
  ]);
  expect(
    slotSpans(hours, [
      { start: 540, end: 780, blocks: true },
      { start: 600, end: 660, blocks: true },
    ])[0],
  ).toEqual({ hour: 9, span: 4 });
  const ids = overlappingIds([
    { id: "a", start: 1, end: 3, blocking: true },
    { id: "b", start: 3, end: 4, blocking: true },
    { id: "c", start: 2, end: 3, blocking: true },
    { id: "cancelled", start: 1, end: 5, blocking: false },
  ]);
  expect([...ids].sort()).toEqual(["a", "c"]);
  const data = {
    starts_at: "2030-05-20T09:00:00-03:00",
    ends_at: "2030-05-20T13:00:00-03:00",
    status: "completed",
    work_started_at: "2030-05-20T09:15:00-03:00",
    completed_at: "2030-05-20T10:10:00-03:00",
  };
  expect(displayInterval(data)).toEqual({
    starts_at: "2030-05-20T12:15:00.000Z",
    ends_at: "2030-05-20T13:10:00.000Z",
  });
  expect(data.ends_at).toContain("13:00:00");
  expect(displayInterval({ ...data, status: "working" }).ends_at).toBe(
    data.ends_at,
  );
});

test("três rascunhos independentes preservam descrição, foto e restauração após expirar a sessão", async ({
  page,
}) => {
  await login(page);
  for (const text of [
    "Primeiro preenchimento",
    "Segundo preenchimento",
    "Terceiro preenchimento",
  ]) {
    await page.getByRole("button", { name: "Agendar", exact: true }).click();
    const form = panel(page);
    await form.getByLabel("O que deve ser feito").fill(text);
    if (text.startsWith("Primeiro"))
      await form
        .locator('input[type="file"]')
        .setInputFiles({
          name: "evidencia.png",
          mimeType: "image/png",
          buffer: png,
        });
    await form
      .getByRole("button", { name: "Minimizar agendamento", exact: true })
      .click();
  }
  const docks = page.locator(".minimized-form");
  await expect(docks).toHaveCount(3);
  const boxes = await docks.evaluateAll((nodes) =>
    nodes.map((n) => {
      const r = n.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom };
    }),
  );
  expect(boxes[0].bottom).toBeLessThanOrEqual(boxes[1].top);
  await docks
    .nth(0)
    .getByRole("button", { name: "Restaurar agendamento" })
    .click();
  await expect(panel(page).getByLabel("O que deve ser feito")).toHaveValue(
    "Primeiro preenchimento",
  );
  await expect(
    panel(page).getByRole("button", {
      name: "Ampliar prévia da foto 1",
      exact: true,
    }),
  ).toHaveCount(1);
  await page.context().clearCookies({ name: "sessionid" });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    page.getByRole("button", { name: "Entrar", exact: true }),
  ).toBeVisible();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.locator(".booking-docks")).toBeHidden();
  await enter(page);
  await expect(docks).toHaveCount(3);
  await docks
    .nth(0)
    .getByRole("button", { name: "Restaurar agendamento" })
    .click();
  await expect(panel(page).getByLabel("O que deve ser feito")).toHaveValue(
    "Primeiro preenchimento",
  );
  await expect(
    panel(page).getByRole("button", {
      name: "Ampliar prévia da foto 1",
      exact: true,
    }),
  ).toHaveCount(1);
  await panel(page)
    .getByRole("button", { name: "Fechar painel", exact: true })
    .click();
  await expect(docks).toHaveCount(2);
  await docks
    .first()
    .getByRole("button", { name: "Restaurar agendamento" })
    .click();
  await expect(panel(page).getByLabel("O que deve ser feito")).toHaveValue(
    "Segundo preenchimento",
  );
});

test("expiração absoluta volta ao login mesmo sem atualização da agenda e falha de rede não desconecta antes", async ({
  page,
}) => {
  await login(page);
  await page.clock.install();
  await page.route("**/api/session/", async (r) => {
    const value = await (await r.fetch()).json();
    value.expires_at = new Date(Date.now() + 5000).toISOString();
    value.server_now = new Date(Date.now()).toISOString();
    await r.fulfill({ json: value });
  });
  const checked = page.waitForResponse((r) =>
    r.url().endsWith("/api/session/"),
  );
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await checked;
  await page.route("**/api/session/", (r) => r.abort("internetdisconnected"));
  await page.clock.fastForward(6000);
  await expect(
    page.getByRole("button", { name: "Entrar", exact: true }),
  ).toBeVisible();
});

test("consulta da API abre janela com comparação e ações visíveis, cancelamento preserva rascunho", async ({
  page,
}) => {
  await login(page);
  await page.route("**/api/clients/search/", (r) =>
    r.fulfill({ json: { results: [] } }),
  );
  await page.route("**/api/store-clients/search/", (r) =>
    r.fulfill({
      json: {
        results: [
          {
            external_id: "qa",
            name: "Cliente da API",
            address: "Rua de teste, 123",
            code: "001",
            city: "Bagé",
            state: "RS",
            document_hint: "Documento QA",
          },
        ],
      },
    }),
  );
  await page.route("**/api/store-clients/preview/", (r) =>
    r.fulfill({
      json: {
        store: { external_id: "qa", name: "Cliente da API" },
        agenda_id: null,
        version: null,
        fields: [
          "Nome",
          "Documento",
          "Endereço",
          "Telefone",
          "E-mail",
          "Contato",
        ].map((label, index) => ({
          key: String(index),
          label,
          agenda: "",
          store: `Informação ${label}`,
          same: false,
        })),
        candidates: [],
        similar: [],
      },
    }),
  );
  let writes = 0;
  await page.route("**/api/store-clients/apply/", (r) => {
    writes++;
    return r.fulfill({
      status: 500,
      json: { detail: "Teste não deve importar." },
    });
  });
  await page.getByRole("button", { name: "Agendar", exact: true }).click();
  await panel(page)
    .getByLabel("O que deve ser feito")
    .fill("Preservar enquanto consulto o cliente");
  await panel(page)
    .getByRole("textbox", { name: "Cliente", exact: true })
    .fill("Empresa sem cadastro");
  await panel(page)
    .getByRole("button", { name: "Buscar na API", exact: true })
    .click();
  const lookup = page.getByRole("dialog", {
    name: "Buscar cliente na API",
    exact: true,
  });
  await expect(lookup).toBeVisible();
  await lookup.getByRole("button", { name: /Cliente da API/ }).click();
  await expect(
    lookup.getByRole("button", { name: "Trazer para a agenda", exact: true }),
  ).toBeVisible();
  const body = await lookup
    .locator(".store-client-body")
    .evaluate((n) => ({ scroll: n.scrollHeight, height: n.clientHeight }));
  expect(body.scroll).toBeLessThanOrEqual(body.height + 1);
  await page.screenshot({
    path: "../.runtime/agenda-flow-20261028/client-lookup.png",
  });
  await page.keyboard.press("Escape");
  await expect(lookup).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).getByLabel("O que deve ser feito")).toHaveValue(
    "Preservar enquanto consulto o cliente",
  );
  expect(writes).toBe(0);
});

test("presença para ao minimizar e após inatividade, volta quando há edição real", async ({
  page,
}) => {
  await login(page);
  await page.clock.install();
  const operations: string[] = [];
  await page.route("**/api/booking-drafts/", (r) => {
    if (r.request().method() !== "GET") operations.push(r.request().method());
    return r.fulfill({
      status: r.request().method() === "DELETE" ? 204 : 200,
      json: r.request().method() === "DELETE" ? undefined : [],
    });
  });
  await page.getByRole("button", { name: "Agendar", exact: true }).click();
  const form = panel(page);
  await form
    .getByRole("combobox", { name: /Técnico responsável/ })
    .fill("Android QA");
  await form.getByRole("option", { name: "Android QA", exact: true }).click();
  await page.clock.fastForward(8000);
  await expect.poll(() => operations.includes("POST")).toBe(true);
  await form.getByRole("button", { name: "Minimizar agendamento" }).click();
  await expect.poll(() => operations.at(-1)).toBe("DELETE");
  const before = operations.length;
  await page.clock.fastForward(180000);
  expect(operations.length).toBe(before);
  await page
    .locator(".minimized-form")
    .getByRole("button", { name: "Restaurar agendamento" })
    .click();
  await expect.poll(() => operations.at(-1)).toBe("POST");
  await page.clock.fastForward(121000);
  await expect.poll(() => operations.at(-1)).toBe("DELETE");
  await form.getByLabel("O que deve ser feito").fill("Continuação após pausa");
  await expect.poll(() => operations.at(-1)).toBe("POST");
});

for (const theme of ["light", "dark"])
  test(`grade diária conserva blocos, destaca sobreposição e ajusta execução concluída · ${theme}`, async ({
    page,
  }) => {
    await login(page);
    const boot = await (await page.request.get("/api/bootstrap/")).json();
    const original = await (
      await page.request.get("/api/appointments/")
    ).json();
    const sample = original[0],
      tech = boot.directory.find((t: any) => t.name === "Android QA");
    const job = (id: number, start: string, end: string) => ({
      ...sample,
      id,
      identifier: `FLOW${id}`,
      technician: tech.id,
      technician_name: tech.name,
      technician_color: tech.color,
      partner_ids: [],
      status: "scheduled",
      client_name: `Cliente ${id}`,
      starts_at: `2030-05-20T${start}:00-03:00`,
      ends_at: `2030-05-20T${end}:00-03:00`,
      occupied_until: `2030-05-20T${end}:00-03:00`,
      work_started_at: null,
      completed_at: null,
    });
    const long = job(98101, "09:00", "13:00"),
      later = job(98102, "14:30", "15:30");
    let jobs = [long, later];
    const reservation = {
      id: 98103,
      version: 1,
      technician: tech.id,
      technician_name: tech.name,
      created_by: boot.user.id,
      creator_name: "Gerência QA",
      created_at: "2030-05-20T08:00:00-03:00",
      starts_at: "2030-05-20T16:00:00-03:00",
      ends_at: "2030-05-20T18:00:00-03:00",
      note: "Buscar o carro na oficina",
    };
    await page.route("**/api/bootstrap/", (r) =>
      r.fulfill({
        json: {
          ...boot,
          directory: [tech],
          company: {
            ...boot.company,
            agenda_hours: {
              "0": [
                { open: "09:00", close: "13:00" },
                { open: "14:00", close: "18:00" },
              ],
            },
          },
        },
      }),
    );
    await page.route("**/api/appointments/?**", (r) =>
      r.fulfill({ json: jobs }),
    );
    await page.route("**/api/calendar-blocks/?**", (r) =>
      r.fulfill({ json: { reservations: [reservation], absences: [] } }),
    );
    await page.evaluate((t) => localStorage.setItem("agenda-theme", t), theme);
    await page.reload();
    const cell = page.locator('.schedule-cell[data-slot-hour="09:00"]');
    await expect(cell).toHaveClass(/span-rows/);
    await expect(
      page.locator('.schedule-cell[data-slot-hour="10:00"]'),
    ).toHaveCount(0);
    expect(await cell.evaluate((el) => getComputedStyle(el).gridRowStart)).toBe(
      "span 4",
    );
    const hold = page.locator('.schedule-cell[data-slot-hour="16:00"]');
    await expect(
      hold.locator(
        ".schedule-slot-head > span, .schedule-slot-head .slot-time",
      ),
    ).toHaveCount(0);
    await expect(hold.locator(".reservation-card")).toHaveCount(1);
    await expect(
      page.locator('.schedule-cell[data-slot-hour="17:00"]'),
    ).toHaveCount(0);
    jobs = [long, job(98104, "10:30", "11:00"), later];
    await page.reload();
    await expect(cell).toHaveClass(/has-overlap/);
    await expect(cell.locator(".appointment")).toHaveCount(2);
    expect(
      await cell.evaluate(
        (el) => getComputedStyle(el, "::after").animationName,
      ),
    ).toBe("overlap-border");
    await page.screenshot({
      path: `../.runtime/agenda-flow-20261028/overlap-${theme}.png`,
    });
    jobs = [
      {
        ...long,
        status: "completed",
        work_started_at: "2030-05-20T09:15:00-03:00",
        completed_at: "2030-05-20T10:10:00-03:00",
      },
      later,
    ];
    await page.reload();
    await expect(cell.locator(".status-completed")).toBeVisible();
    await expect(cell).not.toHaveClass(/has-overlap/);
    await expect(cell).toHaveCSS("grid-row-start", "span 2");
    await expect(cell.locator(".event-start")).toContainText("09:15");
    await expect(cell.locator(".event-end")).toContainText("10:10");
    await expect(
      page.locator('.schedule-cell[data-slot-hour="11:00"]'),
    ).toBeVisible();
  });

test("monitor mostra reserva completa com prévia local e tempo decorrido em vermelho", async ({
  page,
}) => {
  await login(page);
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const tech = boot.directory.find((t: any) => t.name === "Android QA");
  const day = new Date().toLocaleDateString("sv-SE"),
    now = Date.now();
  const reservation = {
    id: 98105,
    version: 1,
    technician: tech.id,
    technician_name: tech.name,
    created_by: boot.user.id,
    creator_name: "Gerência QA",
    created_at: new Date(now - 15 * 60000).toISOString(),
    starts_at: `${day}T11:00:00-03:00`,
    ends_at: `${day}T12:00:00-03:00`,
    note: "Levar a Montana para a oficina",
  };
  await page.route("**/api/bootstrap/", (r) =>
    r.fulfill({ json: { ...boot, directory: [tech] } }),
  );
  await page.route("**/api/appointments/?**", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/calendar-blocks/?**", (r) =>
    r.fulfill({ json: { reservations: [reservation], absences: [] } }),
  );
  await page.goto("/monitor");
  const hold = page.locator(".monitor-hold");
  await expect(hold).toBeVisible();
  await expect(hold).toContainText("Reservado");
  await expect(hold).toContainText("11:00");
  await expect(hold).toContainText("12:00");
  await expect(hold).toContainText("Android QA");
  await expect(hold.locator("em")).toHaveText(/1[56] min/);
  await expect(hold).toHaveCSS("border-top-style", "dashed");
  await expect(hold.locator("em")).toHaveCSS("color", "rgb(239, 83, 80)");
  await hold.hover();
  const preview = page.getByRole("tooltip", { name: "Detalhes da reserva" });
  await expect(preview).toBeVisible();
  await expect(preview).toContainText(reservation.note);
  await expect(preview).toContainText("Gerência QA");
  await page.screenshot({
    path: "../.runtime/agenda-flow-20261028/monitor-reservation.png",
  });
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
});

for (const theme of ["light", "dark"])
  test(`bloqueio: sete dias simétricos, confirmação própria e banner após OK · ${theme}`, async ({
    page,
  }) => {
    await login(page);
    const boot = await (await page.request.get("/api/bootstrap/")).json();
    let manager = true;
    await page.route("**/api/bootstrap/", (r) =>
      r.fulfill({
        json: {
          ...boot,
          user: {
            ...boot.user,
            capabilities: {
              ...boot.user.capabilities,
              manage_agenda_lock: manager,
            },
          },
        },
      }),
    );
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 2);
    let state: any = {
      version: 0,
      active: false,
      starts_on: null,
      ends_on: null,
      starts_at: null,
      expires_at: null,
      actor: "",
    };
    let selected = 0;
    await page.route("**/api/agenda-lock/", async (r) => {
      if (r.request().method() === "POST") {
        selected = r.request().postDataJSON().days;
        state = {
          ...state,
          version: state.version + 1,
          active: true,
          starts_on: today.toLocaleDateString("sv-SE"),
          ends_on: new Date(+tomorrow - 86400000).toLocaleDateString("sv-SE"),
          starts_at: today.toISOString(),
          expires_at: tomorrow.toISOString(),
          actor: "Gerência QA",
          server_now: new Date().toISOString(),
        };
      }
      if (r.request().method() === "DELETE")
        state = { ...state, version: state.version + 1, active: false };
      await r.fulfill({ json: state });
    });
    await page.evaluate((t) => localStorage.setItem("agenda-theme", t), theme);
    await page.reload();
    await page
      .getByRole("button", { name: "Bloquear agenda", exact: true })
      .click();
    const settings = page.getByRole("dialog", {
      name: "Bloquear agenda",
      exact: true,
    });
    await expect(settings.locator(".agenda-lock-days button")).toHaveCount(7);
    const sizes = await settings
      .locator(".agenda-lock-days button")
      .evaluateAll((nodes) =>
        nodes.map((n) => n.getBoundingClientRect().width),
      );
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThan(1);
    await expect(settings).toHaveCSS("animation-name", "agenda-lock-gradient");
    await settings
      .getByRole("button", { name: "Bloquear 2 dias", exact: true })
      .click();
    expect(selected).toBe(2);
    const notice = page.getByRole("dialog", {
      name: "Agenda bloqueada momentaneamente",
      exact: true,
    });
    await expect(notice).toBeVisible();
    await notice.getByRole("button", { name: "OK", exact: true }).click();
    await expect(page.locator(".agenda-lock-banner")).toBeVisible();
    await page.screenshot({
      path: `../.runtime/agenda-flow-20261028/lock-banner-${theme}.png`,
    });
    manager = false;
    await page.reload();
    await expect(notice).toBeVisible();
    await notice.getByRole("button", { name: "OK", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Liberar agenda", exact: true }),
    ).toHaveCount(0);
    await page
      .getByLabel("Ir para data")
      .fill(today.toLocaleDateString("sv-SE"));
    await expect(
      page.getByRole("button", { name: "Agendar", exact: true }),
    ).toBeDisabled();
    await page
      .getByLabel("Ir para data")
      .fill(tomorrow.toLocaleDateString("sv-SE"));
    await expect(
      page.getByRole("button", { name: "Agendar", exact: true }),
    ).toBeEnabled();
    state = { ...state, version: state.version + 1, active: false };
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const released = page.getByRole("dialog", {
      name: "Agenda liberada",
      exact: true,
    });
    await expect(released).toBeVisible();
    await expect(page.locator(".agenda-lock-banner")).toHaveCount(0);
    await page.screenshot({
      path: `../.runtime/agenda-flow-20261028/lock-dialog-${theme}.png`,
    });
    await released.getByRole("button", { name: "OK", exact: true }).click();
  });

test("usuário sem gerência de usuários altera a própria foto pelo canto superior", async ({
  page,
}) => {
  await login(page);
  const username = `self-photo-${Date.now()}`;
  const created = await page.evaluate(async (username) => {
    const csrf =
      document.cookie
        .split("; ")
        .find((c) => c.startsWith("csrftoken="))
        ?.split("=")[1] || "";
    const r = await fetch("/api/users/", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRFToken": csrf },
      body: JSON.stringify({
        username,
        first_name: "Foto própria QA",
        role: "technician",
        is_technician: true,
        password: "QA-only-self-photo-21948!",
      }),
    });
    if (!r.ok) throw Error(await r.text());
    return r.json();
  }, username);
  await page.context().clearCookies({ name: "sessionid" });
  await page.reload();
  await page.getByLabel("Usuário", { exact: true }).fill(username);
  await page
    .getByLabel("Senha", { exact: true })
    .fill("QA-only-self-photo-21948!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page
    .getByRole("button", { name: "Alterar minha foto", exact: true })
    .click();
  const photo = page.getByRole("dialog", { name: "Minha foto", exact: true });
  await expect(photo).toBeVisible();
  await photo
    .locator('input[type="file"]')
    .setInputFiles({ name: "avatar.png", mimeType: "image/png", buffer: png });
  const saved = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/profile/photo/") &&
      r.request().method() === "PATCH",
  );
  await photo.getByRole("button", { name: "Salvar foto", exact: true }).click();
  const response = await saved;
  expect(response.status()).toBe(200);
  expect((await response.json()).id).toBe(created.id);
  await expect(photo).toHaveCount(0);
  await expect(page.locator(".profile-photo-trigger img")).toBeVisible();
  await page
    .getByRole("button", { name: "Alterar minha foto", exact: true })
    .click();
  await photo
    .locator('input[type="file"]')
    .setInputFiles({
      name: "grande.png",
      mimeType: "image/png",
      buffer: Buffer.alloc(1024 * 1024 + 1),
    });
  await expect(photo).toContainText("A foto deve ter no máximo 1 MB.");
  await page.screenshot({
    path: "../.runtime/agenda-flow-20261028/own-photo.png",
  });
});
