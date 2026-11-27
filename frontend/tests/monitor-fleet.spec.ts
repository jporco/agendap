import { test, expect, type Page } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
function weatherFixture() {
  const now = new Date();
  const days = Array.from({ length: 7 }, (_, i) => {
    const at = new Date(now);
    at.setDate(at.getDate() + i + 1);
    return {
      date: at.toLocaleDateString("sv-SE"),
      minimum: 18 + i,
      maximum: 27 + i,
      kind: i % 2 ? "cloudy" : "rain",
      description: i % 2 ? "Nublado" : "Chuva",
      rain: i % 2 === 0,
    };
  });
  return {
    available: true,
    city: "Bagé, RS",
    stale: false,
    fetched_at: now.toISOString(),
    current: {
      temperature: 24.4,
      kind: "partly_cloudy",
      description: "Parcialmente nublado",
      night: false,
      at: now.toISOString(),
      humidity: 67,
      wind_kmh: 12,
    },
    days,
  };
}
async function fixture(
  page: Page,
  { long = false, permission = true, error = false, theme = "dark", completed = false } = {},
) {
  await page.route("**/api/dispatch-notices/", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/team-messages/alerts/", (r) =>
    r.fulfill({ json: { results: [], has_more: false } }),
  );
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const boot = await (await page.request.get("/api/bootstrap/")).json(),
    original = (await (await page.request.get("/api/appointments/")).json())[0];
  const techs = boot.directory
    .filter((u: any) => u.is_technician)
    .slice(0, 2)
    .map((u: any, i: number) => ({
      ...u,
      name: i ? "Elias Garcia Silva" : "Diogo Meinardo",
      is_extra_technician: false,
    }));
  expect(techs).toHaveLength(2);
  const start = new Date();
  start.setHours(9, 0, 0, 0);
  const picked = new Date(start);
  picked.setDate(picked.getDate() - 1);
  const held = {
    id: 991700,
    name: "Montana",
    plate: "QA1700",
    active: true,
    maintenance: false,
    state: "in_use",
    odometer: 85152,
    holder: {
      user: techs[0].id,
      user_name: techs[0].name,
      started_at: picked.toISOString(),
      start_km: 85000,
      start_fuel: "half",
    },
  };
  const available = {
    id: 991701,
    name: "Gol",
    plate: "QA1701",
    active: true,
    maintenance: false,
    state: "available",
    odometer: 123456,
    holder: null,
  };
  const cars: any[] = [
    held,
    available,
    {
      ...available,
      id: 991702,
      name: "Carro em manutenção",
      maintenance: true,
    },
    { ...available, id: 991703, name: "Cadastro inativo", active: false },
    {
      ...available,
      id: 991704,
      name: "Carro reservado",
      state: "in_use",
      legacy_use: { identifier: "QA" },
    },
  ];
  if (long)
    for (let i = 0; i < 9; i++)
      cars.push({
        ...available,
        id: 991710 + i,
        name: `Veículo disponível ${i + 1}`,
        plate: `QA${1710 + i}`,
      });
  let fail = error,
    calls = 0;
  const methods: string[] = [];
  await page.route("**/api/bootstrap/", (r) =>
    r.fulfill({
      json: {
        ...boot,
        directory: techs,
        company: { ...boot.company, fleet_enabled: true },
        user: {
          ...boot.user,
          capabilities: {
            ...boot.user.capabilities,
            fleet_view: permission,
            view_team: true,
          },
        },
      },
    }),
  );
  await page.route("**/api/appointments/?**", (r) =>
    r.fulfill({
      json: techs.map((tech: any, i: number) => ({
        ...original,
        id: 991800 + i,
        identifier: `QA${1800 + i}`,
        technician: tech.id,
        technician_name: tech.name,
        partner_ids: [],
        partner_names: [],
        starts_at: start.toISOString(),
        ends_at: new Date(start.getTime() + 3600000).toISOString(),
        status: completed ? "completed" : "scheduled",
        work_started_at: completed ? new Date(start.getTime() + 20 * 60000).toISOString() : null,
        completed_at: completed ? new Date(start.getTime() + 80 * 60000).toISOString() : null,
        client_address: "Rua de conferência, 123, Bagé, RS",
        client_phone: "(53) 99999-1234",
        service_minutes: completed ? 60 : null,
        client_name: "CLIENTE DE CONFERÊNCIA DO MONITOR",
        client_code: "000123",
        vehicle: i ? available.id : null,
        vehicle_name: i ? "Gol" : "",
        events: [],
        device_status: {},
        sync_issues: [],
      })),
    }),
  );
  await page.route("**/api/calendar-blocks/?**", (r) =>
    r.fulfill({ json: { reservations: [], absences: [] } }),
  );
  await page.route("**/api/booking-drafts/", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/agenda-activity/", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/fleet/vehicles/*/summary/", (r) =>
    r.fulfill({
      json: {
        maintenance: false,
        notes: "Revisão QA",
        last_custody: {
          user_name: "Último responsável QA",
          started_at: picked.toISOString(),
          ended_at: start.toISOString(),
          start_km: 123000,
          end_km: 123456,
        },
        issues: [],
      },
    }),
  );
  await page.route("**/api/fleet/", (r) => {
    calls++;
    methods.push(r.request().method());
    return fail
      ? r.fulfill({
          status: 503,
          json: { detail: "QA: temporariamente indisponível" },
        })
      : r.fulfill({ json: { enabled: true, vehicles: cars } });
  });
  await page.evaluate(
    (value) => localStorage.setItem("agenda-monitor-theme", value),
    theme,
  );
  await page.route("**/api/monitor/weather/", (r) =>
    r.fulfill({ json: weatherFixture() }),
  );
  await page.goto("/monitor");
  await expect(page.locator(".monitor-top")).toBeVisible();
  return {
    held,
    available,
    cars,
    techs,
    methods,
    calls: () => calls,
    fail: (value: boolean) => {
      fail = value;
    },
  };
}
test("carro alterna camada e veículo livre abre último uso sem sair do monitor", async ({
  page,
}, info) => {
  await fixture(page);
  const lane = page.locator(".monitor-car-lane").first();
  const layers = [];
  for (const fraction of [0.2, 0.7])
    layers.push(
      await lane.evaluate((node, f) => {
        const animation = node.getAnimations()[0];
        animation.pause();
        animation.currentTime =
          Number(animation.effect!.getTiming().duration) * f;
        return getComputedStyle(node).zIndex;
      }, fraction),
    );
  expect(layers).toEqual(["1", "3"]);
  const free = page
    .locator(".monitor-fleet-names")
    .first()
    .getByRole("button", { name: "Ver detalhes de Gol", exact: true });
  await expect(free).toBeVisible();
  await page.screenshot({ path: info.outputPath("available-car-label.png") });
  await free.click();
  const dialog = page.getByRole("dialog", {
    name: "Veículo · Gol",
    exact: true,
  });
  await expect(dialog).toContainText("Último responsável QA");
  await expect(dialog).toContainText("Revisão QA");
  await expect(dialog).toContainText("Disponível");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".monitor-top")).toBeVisible();
});
for (const theme of ["dark", "light"])
  test(`carro real no cabeçalho, detalhe e fonte compacta ${theme}`, async ({
    page,
  }, info) => {
    const f = await fixture(page, { theme });
    const headers = page.locator(".monitor-tech"),
      button = page.getByRole("button", {
        name: "Ver veículo de Diogo Meinardo",
        exact: true,
      });
    await expect(button).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: "Ver veículo de Elias Garcia Silva",
        exact: true,
      }),
    ).toHaveCount(0);
    const strip = page.locator(".monitor-fleet-strip");
    await expect(strip).toHaveAttribute(
      "aria-label",
      "Veículos disponíveis: Gol",
    );
    await expect(strip).not.toHaveClass(/is-scrolling/);
    await expect(strip).not.toContainText("QA1701");
    const size = await page
      .locator(".monitor-card p")
      .first()
      .evaluate((e) => ({
        font: parseFloat(getComputedStyle(e).fontSize),
        client: parseFloat(
          getComputedStyle(e).getPropertyValue("--client-size"),
        ),
      }));
    expect(size.font).toBeCloseTo(size.client - 1, 1);
    const bubble = page.locator(".monitor-car-bubble"),
      balloonMotion = page.locator(".monitor-car-bubble-motion");
    await expect(bubble).toHaveText("Montana");
    await expect(bubble).toHaveCSS("font-size", "12px");
    await expect(bubble).toHaveCSS("animation-duration", "8s");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(bubble).toHaveCSS("animation-name", "monitor-car-talk");
    for (const [at, opacity] of [
      [1000, "1"],
      [6000, "0"],
      [9000, "1"],
    ] as const) {
      await bubble.evaluate((node, time) => {
        const animation = node.getAnimations()[0];
        animation.pause();
        animation.currentTime = time;
      }, at);
      await expect(bubble).toHaveCSS("opacity", opacity);
    }
    const frame = await headers.first().boundingBox(),
      balloon = await bubble.boundingBox();
    expect(balloon!.y).toBeGreaterThan(frame!.y + frame!.height);
    expect(balloon!.height).toBeGreaterThanOrEqual(26);
    await page.screenshot({ path: info.outputPath(`balao-${theme}.png`) });
    await button.hover({ force: true });
    await expect(balloonMotion).toHaveCSS("animation-play-state", "paused");
    await expect(button).toHaveCSS("animation-play-state", "paused");
    await page.mouse.move(2, 2);
    await expect(balloonMotion).toHaveCSS("animation-play-state", "running");
    await expect(button).toHaveCSS("animation-play-state", "running");
    // Actual motion resumes after hover, not just the CSS state.
    const before = await button.evaluate(node => node.getAnimations()[0].currentTime as number);
    await expect.poll(() => button.evaluate(node => node.getAnimations()[0].currentTime as number)).toBeGreaterThan(before + 50);
    await button.hover({ force: true });
    await button.click();
    const dialog = page.getByRole("dialog", {
      name: "Veículo · Montana",
      exact: true,
    });
    await expect(dialog).toBeVisible();
    await expect(page.locator(".monitor-car-bubble-lane")).toHaveCSS(
      "visibility",
      "hidden",
    );
    await expect(dialog).toContainText("QA1700");
    await expect(dialog).toContainText("Diogo Meinardo");
    await expect(dialog).toContainText("85.000 km");
    await expect(dialog).toContainText("85.152 km");
    await expect(dialog).toContainText("1/2");
    await expect(
      dialog.getByRole("button", { name: "Fechar painel", exact: true }),
    ).toBeFocused();
    await page.screenshot({ path: info.outputPath(`carro-${theme}.png`) });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await page.mouse.move(2, 2);
    await expect(button).toHaveCSS("animation-play-state", "running");
    await expect(balloonMotion).toHaveCSS("animation-play-state", "running");
    await expect(page.locator(".monitor-top")).toBeVisible();
    expect(f.methods.every((m) => m === "GET")).toBe(true);
  });
test("letreiro só corre quando necessário, mantém gradiente e pausa para leitura", async ({
  page,
}, info) => {
  await fixture(page, { long: true });
  const strip = page.locator(".monitor-fleet-strip"),
    track = strip.locator(".monitor-fleet-track");
  await expect(strip).toHaveClass(/is-scrolling/);
  await expect(track.locator(".monitor-fleet-names")).toHaveCount(2);
  await expect(track).toHaveCSS("animation-name", "monitor-fleet-scroll");
  expect(
    await track
      .locator("span")
      .first()
      .evaluate((e) => getComputedStyle(e).backgroundImage),
  ).toContain("linear-gradient");
  await strip.hover();
  await expect(track).toHaveCSS("animation-play-state", "paused");
  for (const width of [1920, 960, 600, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        page
          .locator(".monitor-top")
          .evaluate((e) => e.scrollWidth <= e.clientWidth),
      )
      .toBe(true);
    const boxes = await Promise.all([
      page.locator(".monitor-heading h1").boundingBox(),
      strip.boundingBox(),
    ]);
    expect(boxes[0]!.x + boxes[0]!.width).toBeLessThanOrEqual(boxes[1]!.x + 1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: info.outputPath("letreiro.png") });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.mouse.move(2, 850);
  await expect(track).toHaveCSS("animation-name", "monitor-fleet-scroll");
  await expect(page.locator(".monitor-car-button")).toHaveCSS(
    "animation-name",
    "monitor-car-drive",
  );
  const button = page.locator(".monitor-car-button");
  const before = await button.evaluate((e) => getComputedStyle(e).transform);
  await page.waitForTimeout(250);
  const after = await button.evaluate((e) => getComputedStyle(e).transform);
  expect(after).not.toBe(before);
});
test("devolução atualiza nomes, remove carrinho e não conserva disponibilidade após falha", async ({
  page,
}) => {
  await page.clock.install();
  const f = await fixture(page);
  await expect(page.locator(".monitor-car-button")).toBeVisible();
  f.held.maintenance = true;
  f.held.state = "maintenance";
  await page.clock.fastForward(15000);
  await expect(page.locator(".monitor-car-button")).toBeVisible();
  f.held.maintenance = false;
  f.held.holder = null as any;
  f.held.state = "available";
  await page.clock.fastForward(15000);
  await expect(page.locator(".monitor-car-button")).toHaveCount(0);
  await expect(page.locator(".monitor-fleet-strip")).toHaveAttribute(
    "aria-label",
    "Veículos disponíveis: Montana   •   Gol",
  );
  f.fail(true);
  await page.clock.fastForward(15000);
  await expect(page.locator(".monitor-fleet-strip")).toContainText(
    "Frota sem atualização",
  );
  await expect(page.locator(".monitor-fleet-strip")).not.toContainText("Gol");
  await expect(page.locator(".monitor-card")).toHaveCount(2);
  expect(f.methods.every((m) => m === "GET")).toBe(true);
});
test("sem permissão da frota não consulta nem mostra carros", async ({
  page,
}) => {
  const f = await fixture(page, { permission: false });
  await expect(page.locator(".monitor-card")).toHaveCount(2);
  await expect(page.locator(".monitor-fleet-strip")).toHaveCount(0);
  await expect(page.locator(".monitor-car-button")).toHaveCount(0);
  expect(f.calls()).toBe(0);
});
test("consulta que não responde expira e a próxima tentativa recupera a frota", async ({
  page,
}) => {
  await page.clock.install();
  const f = await fixture(page);
  await expect(page.locator(".monitor-car-button")).toBeVisible();
  let hung = true;
  await page.route("**/api/fleet/vehicles/*/summary/", (r) =>
    r.fulfill({
      json: {
        maintenance: false,
        notes: "Revisão QA",
        last_custody: {
          user_name: "Último responsável QA",
          started_at: picked.toISOString(),
          ended_at: start.toISOString(),
          start_km: 123000,
          end_km: 123456,
        },
        issues: [],
      },
    }),
  );
  await page.route("**/api/fleet/", (r) => {
    if (hung) return;
    return r.fulfill({ json: { enabled: true, vehicles: f.cars } });
  });
  await page.clock.fastForward(15000);
  await page.clock.fastForward(8001);
  await expect(page.locator(".monitor-fleet-strip")).toContainText(
    "Frota sem atualização",
  );
  await expect(page.locator(".monitor-card")).toHaveCount(2);
  hung = false;
  await page.clock.fastForward(7000);
  await expect(page.locator(".monitor-car-button")).toBeVisible();
  await expect(page.locator(".monitor-fleet-strip")).toHaveAttribute(
    "aria-label",
    "Veículos disponíveis: Gol",
  );
});

for (const theme of ["dark", "light"])
  test(`clima fica à esquerda da data e abre a semana organizada ${theme}`, async ({
    page,
  }, info) => {
    await fixture(page, { theme });
    const button = page.getByRole("button", {
      name: "Previsão do tempo em Bagé, RS: 24°C",
      exact: true,
    });
    await expect(button).toBeEnabled();
    const [weather, date] = await Promise.all([
      button.boundingBox(),
      page.locator(".monitor-heading h1").boundingBox(),
    ]);
    expect(weather!.x + weather!.width).toBeLessThanOrEqual(date!.x + 1);
    await button.click();
    const dialog = page.getByRole("dialog", {
      name: "Previsão do tempo",
      exact: true,
    });
    await expect(dialog).toContainText("Bagé, RS");
    await expect(dialog).toContainText("24°C");
    await expect(dialog).toContainText("67% de umidade");
    await expect(dialog.locator("tbody tr")).toHaveCount(7);
    await expect(dialog).toContainText("Chuva prevista");
    await expect(dialog).toContainText("Sem chuva prevista");
    await expect(
      dialog.getByRole("link", { name: "MET Norway", exact: true }),
    ).toHaveAttribute("href", "https://api.met.no/");
    await page.screenshot({ path: info.outputPath(`clima-${theme}.png`) });
    await page.setViewportSize({ width: 390, height: 900 });
    const box = await dialog.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    await page.screenshot({
      path: info.outputPath(`clima-estreito-${theme}.png`),
    });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });
test("falha ou atraso do clima não impede agenda e detalhe do carro", async ({
  page,
}) => {
  await fixture(page);
  await page.route("**/api/monitor/weather/", (r) =>
    r.fulfill({ json: { available: false, city: "Bagé, RS" } }),
  );
  await page.reload();
  await expect(page.locator(".monitor-weather")).toBeDisabled();
  await expect(page.locator(".monitor-card")).toHaveCount(2);
  await page.route("**/api/monitor/weather/", () => {});
  await page.reload();
  await expect(page.locator(".monitor-card")).toHaveCount(2);
  await page.locator(".monitor-tech").first().hover();
  await page
    .getByRole("button", { name: "Ver veículo de Diogo Meinardo", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Veículo · Montana", exact: true }),
  ).toBeVisible();
});
test("clima não consulta a cada atualização da agenda e informa previsão em cache", async ({
  page,
}) => {
  await page.clock.install();
  await fixture(page);
  let calls = 0;
  await page.route("**/api/monitor/weather/", (r) => {
    calls++;
    return r.fulfill({ json: { ...weatherFixture(), stale: true } });
  });
  await page.reload();
  await expect(page.locator(".monitor-weather")).toBeEnabled();
  expect(calls).toBe(1);
  await page.clock.fastForward(9 * 60000);
  expect(calls).toBe(1);
  await page.clock.fastForward(60000);
  await expect.poll(() => calls).toBe(2);
  await page.locator(".monitor-weather").click();
  await expect(
    page.getByRole("dialog", { name: "Previsão do tempo", exact: true }),
  ).toContainText("última previsão disponível");
});

test("balão flutuante acompanha o carro sem cortar as bordas da tela", async ({
  page,
}) => {
  const f = await fixture(page);
  f.cars[0].holder.user = f.techs[1].id;
  f.cars[0].holder.user_name = f.techs[1].name;
  f.cars[0].name = "Montana da equipe";
  await page.reload();
  const bubble = page.locator(".monitor-car-bubble");
  await expect(bubble).toHaveText("Montana da equipe");
  for (const width of [1440, 600, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.mouse.move(0, 880);
    for (const progress of [0, 0.48, 0.8]) {
      await page
        .locator(
          ".monitor-car-button, .monitor-car-bubble-motion, .monitor-car-bubble",
        )
        .evaluateAll((nodes, point) => {
          for (const node of nodes) {
            const animation = node.getAnimations()[0];
            animation.pause();
            animation.currentTime = node.classList.contains(
              "monitor-car-bubble",
            )
              ? 1000
              : Number(animation.effect!.getTiming().duration) * point;
          }
        }, progress);
      const balloon = await bubble.boundingBox(),
        car = await page.locator(".monitor-car-button").boundingBox();
      expect(balloon!.x).toBeGreaterThanOrEqual(0);
      expect(balloon!.x + balloon!.width).toBeLessThanOrEqual(width);
      expect(
        Math.min(
          Math.abs(balloon!.x - car!.x),
          Math.abs(balloon!.x + balloon!.width - car!.x),
        ),
      ).toBeLessThan(65);
    }
  }
  f.cars[0].holder = null;
  await page.reload();
  await expect(bubble).toHaveCount(0);
});

test("data brasileira e preview com horários A/R e contatos interativos", async ({page}, info) => {
  await fixture(page, {completed:true});
  const date = page.getByRole("textbox", {name:"Data", exact:true});
  const today = new Date().toLocaleDateString("pt-BR");
  await expect(date).toHaveValue(today);
  await date.fill("31/02/2030");
  await date.press("Enter");
  await expect(date).toHaveValue(today);
  await date.fill("20/05/2030");
  await date.press("Enter");
  await expect(date).toHaveValue("20/05/2030");
  await page.getByRole("button", {name:"Próximo dia", exact:true}).click();
  await expect(date).toHaveValue("21/05/2030");
  await page.getByRole("button", {name:"Hoje",exact:true}).click();
  await page.locator(".monitor-card").first().hover();
  const preview = page.getByRole("tooltip");
  await expect(preview).toBeVisible();
  await expect(preview.locator("header")).toContainText("A:");
  await expect(preview.locator("header")).toContainText("R:");
  await expect(preview).not.toContainText("Real:");
  const map = preview.getByRole("link", {name:"Rua de conferência, 123, Bagé, RS"});
  await expect(map).toHaveAttribute("href", "https://www.google.com/maps/search/?api=1&query=Rua%20de%20confer%C3%AAncia%2C%20123%2C%20Bag%C3%A9%2C%20RS");
  await map.evaluate(node => node.addEventListener("click", event => event.preventDefault()));
  await map.click();
  await expect(preview).toBeVisible();
  await preview.getByRole("button", {name:"(53) 99999-1234",exact:true}).click();
  await expect(preview.getByRole("link", {name:"WhatsApp",exact:true})).toHaveAttribute("href", "https://wa.me/5553999991234");
  await expect(preview.getByRole("link", {name:"Telefone",exact:true})).toHaveAttribute("href", "tel:+5553999991234");
  await page.screenshot({path:info.outputPath("monitor-preview-contacts.png")});
});
