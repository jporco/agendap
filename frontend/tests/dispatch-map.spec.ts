import { expect, test } from "@playwright/test";
import { setup } from "./agenda118-helpers";

test.use({ baseURL: "http://127.0.0.1:8021" });

test("mapa consulta endereço sob demanda e permite escolher atendimentos do mesmo pin", async ({
  page,
}) => {
  const { boot } = await setup(page, false, false);
  await page.context().addCookies([
    {
      name: `agenda-map-layout-${boot.user.id}`,
      value: "stack",
      url: "http://127.0.0.1:8021",
    },
  ]);
  await page.route("**/api/bootstrap/", (route) =>
    route.fulfill({
      json: {
        ...boot,
        user: {
          ...boot.user,
          capabilities: {
            ...boot.user.capabilities,
            view_dispatch_map: true,
            edit_dispatch_coordinates: true,
          },
        },
      },
    }),
  );
  await page.route("https://tile.openstreetmap.org/**", (route) =>
    route.abort(),
  );
  const date = "2030-05-20T09:00:00-03:00";
  const point = { latitude: -31.33, longitude: -54.1, city: "Bagé" };
  let located = false;
  await page.route("**/api/dispatch/map/?**", (route) =>
    route.fulfill({
      json: {
        base: null,
        appointments: ["Cliente QA A", "Cliente QA B"].map((client, index) => ({
          client,
          id: index + 1,
          starts_at: date,
          technician: "Técnico QA",
          status: "scheduled",
          address: "Endereço de teste",
          ...(located ? point : { latitude: null, longitude: null, city: "" }),
        })),
        suggestions: [],
      },
    }),
  );
  let descriptions = 0;
  await page.route("**/api/dispatch/map/appointments/*/", (route) => {
    descriptions++;
    return route.fulfill({ json: { description: "Descrição logo abaixo" } });
  });
  let lookups = 0;
  await page.route("**/api/dispatch/locations/1/locate/", (route) => {
    lookups++;
    return route.fulfill({
      json: [{ ...point, label: "Endereço encontrado" }],
    });
  });
  await page.route("**/api/dispatch/locations/1/", async (route) => {
    expect(route.request().method()).toBe("PATCH");
    expect(route.request().postDataJSON()).toEqual(point);
    located = true;
    await route.fulfill({ json: {} });
  });
  const openMenu = page.getByRole("button", {
    name: "Abrir menu",
    exact: true,
  });
  if (await openMenu.isVisible()) await openMenu.click();
  await page.getByRole("button", { name: "Mapa", exact: true }).click();
  await expect(page.locator(".dispatch-map-canvas")).toBeVisible();
  await expect(page.locator(".dispatch-pin")).toHaveCount(0);
  expect(lookups).toBe(0);
  expect(descriptions).toBe(0);
  const first = page
    .locator(".dispatch-map-entry")
    .filter({ hasText: "Cliente QA A" });
  await expect(first.getByRole("button")).toContainText("Endereço de teste");
  await first.getByRole("button").click();
  await expect(first.getByText("Descrição logo abaixo")).toBeVisible();
  expect(descriptions).toBe(1);
  await expect(
    page.getByText("Conferir endereço", { exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Localizar endereço" }).click();
  await page.getByRole("button", { name: "Endereço encontrado" }).click();
  await page.getByRole("button", { name: "Salvar coordenadas" }).click();
  await expect(page.locator(".dispatch-pin")).toHaveCount(1);
  expect(lookups).toBe(1);
  await page.locator(".dispatch-pin-group").click();
  const popup = page.locator(".dispatch-pin-popup");
  await expect(popup.getByRole("button")).toHaveCount(2);
  await expect(popup.getByText(/Técnico QA · Agendado/)).toHaveCount(2);
  await popup.getByRole("button", { name: /Cliente QA B/ }).click();
  await expect(
    page.locator(".dispatch-map-row").filter({ hasText: "Cliente QA B" }),
  ).toHaveAttribute("aria-expanded", "true");
});

test("carrega os endereços do dia sem bloquear a lista e mostra cartões com foto", async ({
  page,
}) => {
  const { boot } = await setup(page, false, false);
  await page.context().addCookies([
    {
      name: `agenda-map-layout-${boot.user.id}`,
      value: "stack",
      url: "http://127.0.0.1:8021",
    },
  ]);
  await page.route("**/api/bootstrap/", (route) =>
    route.fulfill({
      json: {
        ...boot,
        user: {
          ...boot.user,
          capabilities: { ...boot.user.capabilities, view_dispatch_map: true },
        },
      },
    }),
  );
  await page.route("https://tile.openstreetmap.org/**", (route) =>
    route.abort(),
  );
  await page.route("**/avatar-test.png", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28"><rect width="28" height="28" fill="steelblue"/></svg>',
    }),
  );
  const point = { latitude: -31.33, longitude: -54.1, city: "Bagé" };
  const nextPoint = { ...point, longitude: -54.11 };
  let fetched = 0;
  let showNew = false;
  await page.route("**/api/dispatch/map/?**", (route) =>
    route.fulfill({
      json: {
        base: null,
        suggestions: [],
        appointments: [
          {
            client: "Cliente automático",
            id: 23,
            starts_at: "2030-05-20T09:00:00-03:00",
            technician: "Técnico QA",
            avatar_thumb_url: "/avatar-test.png",
            status: "scheduled",
            address: "Rua QA, 9, Bagé, RS",
            ...(fetched
              ? { ...point, location_state: "automatic" }
              : {
                  latitude: null,
                  longitude: null,
                  city: "",
                  location_state: "pending",
                }),
          },
          ...(showNew
            ? [
                {
                  id: 24,
                  client: "Cliente adicionado",
                  starts_at: "2030-05-20T11:00:00-03:00",
                  technician: "Técnico QA",
                  status: "scheduled",
                  address: "Rua QA, 10, Bagé, RS",
                  ...(fetched > 1
                    ? nextPoint
                    : { latitude: null, longitude: null, city: "" }),
                  location_state: fetched > 1 ? "automatic" : "pending",
                },
              ]
            : []),
        ],
      },
    }),
  );
  let unblock!: () => void;
  const wait = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  await page.route("**/api/dispatch/map/locate/", async (route) => {
    await wait;
    const addressPoint =
      route.request().postDataJSON().appointment === 24 ? nextPoint : point;
    fetched++;
    await route.fulfill({ json: { state: "automatic", point: addressPoint } });
  });
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("button", { name: "Mapa", exact: true }).click();
  await expect(page.getByRole("progressbar")).toBeVisible();
  await expect(
    page.getByText("Cliente automático", { exact: true }),
  ).toBeVisible();
  unblock();
  const pin = page.locator(".dispatch-pin-active");
  await expect(page.locator(".main-column")).toHaveCSS(
    "background-image",
    /radial-gradient/,
  );
  await expect(page.locator(".dispatch-map-wrap")).not.toHaveCSS(
    "box-shadow",
    "none",
  );
  await pin.hover();
  const card = page.locator(".dispatch-marker-preview");
  await expect(card.getByText("Cliente automático")).toBeVisible();
  await expect
    .poll(() =>
      card
        .locator("img")
        .evaluate((node: HTMLImageElement) => node.naturalWidth),
    )
    .toBeGreaterThan(0);
  await page.getByRole("button", { name: "Mostrar todos os cartões" }).click();
  await expect(card).toHaveCount(1);
  await expect(card).toBeVisible();
  await page.getByRole("button", { name: "Ocultar todos os cartões" }).click();
  await expect(card).toHaveCount(0);
  const date = page.locator("input[type=date]");
  await date.fill("2030-05-20");
  await date.blur();
  await page.keyboard.press("ArrowRight");
  await expect(date).toHaveValue("2030-05-21");
  await page.getByRole("button", { name: "Dia anterior" }).click();
  await expect(date).toHaveValue("2030-05-20");
  await expect(pin).toHaveCount(1);
  expect(fetched).toBe(1);
  showNew = true;
  await expect(
    page.getByText("Cliente adicionado", { exact: true }),
  ).toBeVisible({ timeout: 10_000 });
  await expect(pin).toHaveCount(2);
  expect(fetched).toBe(2);
});

test("centralizar, zoom por roda, cartões sobrepostos e status ativos", async ({
  page,
}) => {
  const { boot } = await setup(page, false, false);
  await page.context().addCookies([
    {
      name: `agenda-map-layout-${boot.user.id}`,
      value: "stack",
      url: "http://127.0.0.1:8021",
    },
  ]);
  await page.route("**/api/bootstrap/", (route) =>
    route.fulfill({
      json: {
        ...boot,
        user: {
          ...boot.user,
          capabilities: { ...boot.user.capabilities, view_dispatch_map: true },
        },
      },
    }),
  );
  await page.route("https://tile.openstreetmap.org/**", (route) =>
    route.abort(),
  );
  await page.route("**/api/dispatch/map/?**", (route) =>
    route.fulfill({
      json: {
        base: null,
        suggestions: [],
        appointments: [
          {
            id: 501,
            client: "Primeiro cartão",
            technician: "Técnico A",
            status: "working",
            latitude: -31.33,
            longitude: -54.1,
          },
          {
            id: 502,
            client: "Segundo cartão",
            technician: "Técnico B",
            status: "traveling",
            latitude: -31.3306,
            longitude: -54.1006,
          },
          {
            id: 503,
            client: "Atrasado",
            technician: "Técnico C",
            status: "scheduled",
            latitude: -31.333,
            longitude: -54.103,
          },
        ].map((row) => ({
          ...row,
          starts_at: "2020-01-01T08:00:00-03:00",
          city: "Bagé",
          address: "Rua de teste",
          location_state: "confirmed",
        })),
      },
    }),
  );
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("button", { name: "Mapa", exact: true }).click();
  const center = page.getByRole("button", { name: "Centralizar", exact: true });
  await expect(center).toBeEnabled();
  const pins = page.locator(".dispatch-pin-live");
  await expect(pins).toHaveCount(3);
  for (const phase of ["sky", "orange", "red"])
    await expect(
      page.locator('.dispatch-pin[data-phase="' + phase + '"]'),
    ).toHaveCount(1);
  await expect(pins.first()).toHaveCSS("animation-name", "none");
  expect(
    await pins
      .first()
      .evaluate((el) => getComputedStyle(el, "::before").animationName),
  ).toBe("dispatch-pin-pulse");
  const canvas = page.getByRole("region", { name: "Mapa de atendimentos" });
  const positions = () =>
    pins.evaluateAll((els) =>
      els.map((el) => {
        const pin = el.getBoundingClientRect();
        const map = el.closest(".dispatch-map-canvas")!.getBoundingClientRect();
        return [Math.round(pin.x - map.x), Math.round(pin.y - map.y)];
      }),
    );
  const before = await positions();
  await canvas.hover();
  const scroll = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, -350);
  await expect.poll(positions).not.toEqual(before);
  expect(await page.evaluate(() => scrollY)).toBe(scroll);
  await center.click();
  await expect.poll(positions).toEqual(before);
  await page.getByRole("button", { name: "Mostrar todos os cartões" }).click();
  const cards = page.locator(".dispatch-marker-tooltip");
  await expect(cards).toHaveCount(3);
  const one = cards.filter({ hasText: "Primeiro cartão" });
  await one.dispatchEvent("mouseenter");
  // Mouseover of the originating pin must move its tooltip to the front.
  await page
    .locator('.dispatch-pin[data-phase="sky"]')
    .dispatchEvent("mouseover");
  await expect
    .poll(() => cards.last().textContent())
    .toContain("Primeiro cartão");
  const two = cards.filter({ hasText: "Segundo cartão" });
  await two.dispatchEvent("mouseenter");
  await expect(two).toHaveCSS("pointer-events", "auto");
  await two.hover();
  await expect(two).toHaveCSS("z-index", "10000");

  await page
    .getByRole("button", { name: "Medir distância entre atendimentos" })
    .click();
  const firstChoice = page.getByRole("checkbox", {
    name: "Medir distância: Primeiro cartão",
  });
  await firstChoice.check();
  await page
    .getByRole("checkbox", { name: "Medir distância: Segundo cartão" })
    .check();
  const distance = page.locator(".dispatch-distance-label");
  await expect(distance).toHaveText(/\d+ m · linha reta/);
  await expect(
    page.locator(".leaflet-overlay-pane path[stroke-dasharray]"),
  ).toHaveCount(1);
  await firstChoice.uncheck();
  await expect(distance).toHaveCount(0);

  await page
    .getByRole("button", { name: "Alternar disposição do mapa" })
    .click();
  await expect(page.locator(".dispatch-map-page")).toHaveClass(
    /is-side-by-side/,
  );
  const row = page.locator(".dispatch-map-row").first();
  await expect(row.locator("strong")).toBeVisible();
  await expect(row.locator("small")).not.toBeVisible();
  const mapBox = await page.locator(".dispatch-map-wrap").boundingBox();
  const listBox = await page
    .locator(".dispatch-map-list")
    .first()
    .boundingBox();
  expect(mapBox!.x + mapBox!.width).toBeLessThan(listBox!.x);
  const wrapper = page.locator(".dispatch-map-wrap");
  await expect(wrapper).toHaveCSS("resize", "both");
  // CSS resizing is native. Persist the resulting dimensions on pointer release.
  await wrapper.evaluate((node) => {
    node.style.height = "375px";
    node.style.width = "520px";
    node.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    window.dispatchEvent(new PointerEvent("pointerup"));
  });
  const cookies = await page.context().cookies();
  const size = cookies.find(
    (cookie) =>
      cookie.name.startsWith("agenda-map-height-") &&
      cookie.name.endsWith("-side"),
  );
  const layout = cookies.find((cookie) =>
    cookie.name.startsWith("agenda-map-layout-"),
  );
  expect(size).toBeDefined();
  expect(layout?.value).toBe("side");
  const dimensions = JSON.parse(decodeURIComponent(size!.value));
  expect(dimensions.height).toBe(375);
  expect(dimensions.width).toBe(520);
  await page
    .getByRole("button", { name: "Alternar disposição do mapa" })
    .click();
  await expect(row.locator("small")).toBeVisible();
  await page
    .getByRole("button", { name: "Alternar disposição do mapa" })
    .click();
  await expect(wrapper).toHaveCSS("height", "375px");
  await center.click();
  await expect
    .poll(async () =>
      pins.evaluateAll((els) =>
        els.every((el) => {
          const point = el.getBoundingClientRect();
          const map = el
            .closest(".dispatch-map-canvas")!
            .getBoundingClientRect();
          return (
            point.left >= map.left &&
            point.right <= map.right &&
            point.top >= map.top &&
            point.bottom <= map.bottom
          );
        }),
      ),
    )
    .toBe(true);
  await page.screenshot({
    path: "../.runtime/validacao-local-novembro/mapa-lateral-medicao.png",
  });
});

test("disposição lateral padrão, seleção centralizada e linha sem localização", async ({
  page,
}) => {
  const { boot } = await setup(page, false, false);
  await page.route("**/api/bootstrap/", (route) =>
    route.fulfill({
      json: {
        ...boot,
        user: {
          ...boot.user,
          capabilities: { ...boot.user.capabilities, view_dispatch_map: true },
        },
      },
    }),
  );
  await page.route("https://tile.openstreetmap.org/**", (route) =>
    route.abort(),
  );
  await page.route("**/api/dispatch/map/appointments/*/", (route) =>
    route.fulfill({ json: { description: "Verificar equipamento" } }),
  );
  await page.route("**/api/dispatch/map/?**", (route) =>
    route.fulfill({
      json: {
        base: null,
        suggestions: [],
        appointments: [
          {
            id: 601,
            client: "Ponto selecionável",
            technician: "Técnico",
            address: "Rua QA",
            status: "completed",
            starts_at: "2030-05-20T08:00:00-03:00",
            latitude: -31.33,
            longitude: -54.1,
            city: "Bagé",
            location_state: "confirmed",
          },
          {
            id: 602,
            client: "Sem ponto",
            technician: "Técnico",
            address: "Rua não localizada",
            status: "scheduled",
            starts_at: "2030-05-20T09:00:00-03:00",
            latitude: null,
            longitude: null,
            city: "",
            location_state: "review",
          },
        ],
      },
    }),
  );
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("button", { name: "Mapa", exact: true }).click();
  await expect(page.locator(".dispatch-map-page")).toHaveClass(
    /is-side-by-side/,
  );
  const missing = page
    .locator(".dispatch-map-row")
    .filter({ hasText: "Sem ponto" });
  await expect(missing).toHaveClass(/is-unmapped/);
  await expect(missing.locator("strong")).toHaveCSS(
    "text-decoration-line",
    "underline",
  );
  const row = page
    .locator(".dispatch-map-row")
    .filter({ hasText: "Ponto selecionável" });
  await row.click();
  await expect(page.locator(".dispatch-pin-selected")).toHaveCount(1);
  await expect(page.locator(".dispatch-map-description")).toHaveText(
    "Verificar equipamento",
  );
  await expect
    .poll(() =>
      page.locator(".dispatch-pin-selected").evaluate((el) => {
        const point = el.getBoundingClientRect();
        const map = el.closest(".dispatch-map-canvas")!.getBoundingClientRect();
        return (
          Math.abs(
            (point.left + point.right) / 2 - (map.left + map.right) / 2,
          ) < 25 && Math.abs(point.bottom - 5 - (map.top + map.bottom) / 2) < 25
        );
      }),
    )
    .toBe(true);
  await missing.click();
  await expect(page.locator(".dispatch-pin-selected")).toHaveCount(0);
  await page.screenshot({
    path: "../.runtime/validacao-local-novembro/mapa-selecao-local.png",
  });
});
