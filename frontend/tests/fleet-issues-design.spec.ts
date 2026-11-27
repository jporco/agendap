import { test, expect, type Page } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
const car = {
  id: 4,
  name: "Montana",
  plate: "QXY5A52",
  brand: "Chevrolet",
  year: 2020,
  active: true,
  maintenance: false,
  odometer: 84458,
  next_maintenance_km: null,
  notes: "",
  version: 1,
  holder: null,
  legacy_use: null,
  state: "available",
  maintenance_due: false,
};
const issue = {
  id: 1,
  vehicle: 4,
  vehicle_name: "Montana",
  description: "Para-brisa com problema na inspeção.",
  item: "windscreen",
  severity: "medium",
  state: "pending",
  actor: "Diogo Meinardo",
  created_at: "2026-10-23T10:46:03.282696Z",
  resolution: "",
  resolved_by: null,
  version: 1,
  source: { inspection: 31, custody: 77 },
};
const history = {
  id: 77,
  vehicle: 4,
  vehicle_name: "Montana",
  plate: car.plate,
  user: 5,
  user_name: "Técnico do histórico",
  started_at: "2026-10-23T10:45:00Z",
  ended_at: null,
  start_km: 84458,
  end_km: null,
  inspections: [],
};
const overview = {
  enabled: true,
  vehicles: [car],
  own: null,
  requests: [],
  people: [],
  fuel: { half: "1/2" },
  items: { windscreen: "Para-brisa" },
  positions: { front: "Frente", rear: "Traseira" },
  day: "2026-10-25",
};
async function setup(page: Page, rows: any[] = [issue]) {
  await page.route("**/api/dispatch-notices/", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/team-messages/alerts/", (r) =>
    r.fulfill({ json: { results: [], has_more: false } }),
  );
  await page.route("**/api/fleet/problem-alerts/**", (r) =>
    r.fulfill({ json: { unread: 0, results: [] } }),
  );
  await page.route("**/api/fleet/", (r) => r.fulfill({ json: overview }));
  await page.route(/\/api\/fleet\/issues\/\?/, (r) =>
    r.fulfill({ json: { results: rows, next: null } }),
  );
  await page.route(/\/api\/fleet\/history\/\?/, (r) =>
    r.fulfill({ json: { results: [history], next: null } }),
  );
  await page.route(/\/api\/fleet\/maintenance\/\?/, (r) =>
    r.fulfill({ json: { results: [], next: null } }),
  );
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Notificações", exact: true }),
  ).toBeVisible();
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  await page
    .locator(".sidebar")
    .getByRole("button", { name: /^Frota/ })
    .click();
  await expect(page.locator(".fleet-vehicle")).toBeVisible();
}
async function issues(page: Page) {
  await page
    .getByRole("button", { name: "Avarias e alertas", exact: true })
    .click();
  await expect(page.locator(".fleet-issue").first()).toBeVisible();
}
async function fits(page: Page, selector = ".fleet-page") {
  const overflow = await page.locator(selector).evaluate((root) =>
    [...root.querySelectorAll("*")]
      .filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1);
      })
      .map((e) => ({ tag: e.tagName, cls: e.className })),
  );
  expect(overflow).toEqual([]);
}
for (const theme of ["light", "dark"])
  for (const width of [1440, 760, 390])
    test(`avarias organizadas sem tabela fantasma · ${theme} · ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 950 });
      await page.addInitScript(
        (theme) => localStorage.setItem("agenda-theme", theme),
        theme,
      );
      await setup(page);
      await issues(page);
      const root = page.locator(".fleet-page"),
        card = page.locator(".fleet-issue");
      await expect(root.getByText("Invalid Date", { exact: true })).toHaveCount(
        0,
      );
      await expect(
        root.getByRole("columnheader", { name: "Retirada" }),
      ).toHaveCount(0);
      await expect(
        root.getByRole("button", { name: "Inspeções e fotos", exact: true }),
      ).toHaveCount(0);
      await expect(root.getByText("Em uso", { exact: true })).toHaveCount(0);
      await expect(card).toContainText("23/10/2026");
      await expect(card).toContainText("07:46");
      await expect(card).toContainText(car.plate);
      await expect(card).toContainText("Diogo Meinardo");
      await expect(card.getByText("Pendente", { exact: true })).toBeVisible();
      await expect(
        card.getByLabel("Resolução da avaria", { exact: true }),
      ).toHaveCount(0);
      await fits(page);
      await page.screenshot({
        path: `../.runtime/fleet-issues-20261025/issues-${theme}-${width}.png`,
        fullPage: true,
      });
      await card
        .getByRole("button", { name: "Resolver avaria", exact: true })
        .click();
      await expect(
        card.getByLabel("Resolução da avaria", { exact: true }),
      ).toBeFocused();
      const buttons = await card
        .locator(".fleet-resolution-actions .button")
        .evaluateAll((xs) => xs.map((x) => x.getBoundingClientRect()));
      expect(Math.abs(buttons[0].height - buttons[1].height)).toBeLessThan(1);
      await fits(page);
      await page.screenshot({
        path: `../.runtime/fleet-issues-20261025/resolve-${theme}-${width}.png`,
        fullPage: true,
      });
    });
test("histórico, avarias e manutenção usam somente os próprios campos", async ({
  page,
}) => {
  await setup(page);
  await issues(page);
  await page
    .getByRole("button", { name: "Histórico da equipe", exact: true })
    .click();
  await expect(
    page.getByRole("columnheader", { name: "Retirada", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Técnico do histórico", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".fleet-issue")).toHaveCount(0);
  await page.getByRole("button", { name: "Manutenções", exact: true }).click();
  await expect(
    page.getByText("Nenhum registro encontrado", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "Retirada", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".fleet-page")).not.toContainText("Invalid Date");
});

const sourceDetail = {
  ...history,
  user_name: "Diogo Meinardo",
  source_issue: 1,
  inspections: [
    {
      id: 31,
      kind: "pickup",
      actor: "Diogo Meinardo",
      created_at: "2026-10-23T10:46:00Z",
      odometer: 84458,
      fuel: "half",
      answers: { windscreen: false },
      items: { windscreen: "Para-brisa" },
      notes: "Trinca visível no para-brisa",
      photos: [
        { id: "source-front", position: "front", url: "/qa-source-front.png" },
      ],
    },
  ],
};

for (const theme of ["light", "dark"])
  for (const width of [1440, 390])
    test(`data abre check-in exato com fotos · ${theme} · ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 950 });
      await page.addInitScript(
        (theme) => localStorage.setItem("agenda-theme", theme),
        theme,
      );
      let writes = 0,
        historyLoads = 0,
        issueLoads = 0;
      page.on("request", (r) => {
        if (r.url().includes("/api/fleet/") && r.method() !== "GET") writes++;
        if (r.url().includes("/api/fleet/history/")) historyLoads++;
        if (/\/api\/fleet\/issues\/\?/.test(r.url())) issueLoads++;
      });
      await page.route("**/api/fleet/issues/1/inspection/", (r) =>
        r.fulfill({ json: sourceDetail }),
      );
      await page.route("**/qa-source-front.png", (r) =>
        r.fulfill({
          contentType: "image/png",
          body: Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJ1sAAAAASUVORK5CYII=",
            "base64",
          ),
        }),
      );
      await setup(page);
      await issues(page);
      const initialLoads = issueLoads;
      const date = page.getByRole("button", {
        name: "Abrir check-in de origem da avaria #1",
        exact: true,
      });
      await expect(date).toContainText("23/10/2026, 07:46");
      await date.focus();
      await date.press("Enter");
      const panel = page.locator(".fleet-inspection-history");
      await expect(panel).toBeVisible();
      await expect(
        page.getByText("Diogo Meinardo · Inspeção de origem · Avaria #1", {
          exact: true,
        }),
      ).toBeVisible();
      await expect(panel.locator("section")).toHaveCount(1);
      await expect(panel).toContainText("Trinca visível no para-brisa");
      await expect(panel.locator(".fleet-warning")).toHaveText("Para-brisa");
      const photo = panel.getByRole("link", {
        name: "Abrir foto Frente em tamanho original",
      });
      await expect(photo).toHaveAttribute("href", "/qa-source-front.png");
      await expect(photo).toHaveAttribute("target", "_blank");
      await expect(photo.locator("img")).toHaveJSProperty("naturalWidth", 1);
      await fits(page, "dialog[open]");
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      expect(writes).toBe(0);
      await page.screenshot({
        path: `../.runtime/fleet-issue-source-20261025/source-${theme}-${width}.png`,
        fullPage: true,
      });
      await page
        .getByRole("button", { name: "Fechar painel", exact: true })
        .click();
      await expect(page.locator(".fleet-inspection-history")).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Avarias e alertas", exact: true }),
      ).toHaveClass(/active/);
      await expect(page.getByRole("combobox", { name: "Veículo", exact: true })).toHaveValue("");
      await expect(page.locator(".fleet-issue")).toContainText(
        issue.description,
      );
      expect(historyLoads).toBe(0);
      expect(issueLoads).toBe(initialLoads);
    });

for (const close of ["button", "escape"])
  test(`abrir e fechar inspeção preserva filtro e segunda página · ${close}`, async ({
    page,
  }) => {
    await setup(page);
    let historyLoads = 0;
    const queries: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/fleet/history/")) historyLoads++;
    });
    await page.route(/\/api\/fleet\/issues\/\?/, (r) => {
      const url = new URL(r.request().url());
      queries.push(url.search);
      const second = url.searchParams.get("offset") === "50";
      return r.fulfill({
        json: {
          results: [
            second
              ? { ...issue, id: 51, description: "Avaria da segunda página" }
              : issue,
          ],
          next: second ? null : 50,
        },
      });
    });
    await page.route("**/api/fleet/issues/51/inspection/", (r) =>
      r.fulfill({ json: { ...sourceDetail, source_issue: 51 } }),
    );
    await issues(page);
    await page.getByRole("combobox", { name: "Veículo", exact: true }).selectOption("4");
    await expect.poll(() => queries.at(-1)).toContain("vehicle=4");
    await page.getByRole("button", { name: "Próxima", exact: true }).click();
    await expect(page.locator(".fleet-issue")).toContainText(
      "Avaria da segunda página",
    );
    const before = [...queries];
    await page
      .getByRole("button", {
        name: "Abrir check-in de origem da avaria #51",
        exact: true,
      })
      .click();
    await expect(page.locator(".fleet-inspection-history")).toBeVisible();
    if (close === "button")
      await page
        .getByRole("button", { name: "Fechar painel", exact: true })
        .click();
    else await page.keyboard.press("Escape");
    await expect(page.locator(".fleet-inspection-history")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Avarias e alertas", exact: true }),
    ).toHaveClass(/active/);
    await expect(page.getByRole("combobox", { name: "Veículo", exact: true })).toHaveValue("4");
    await expect(page.locator(".fleet-issue")).toContainText(
      "Avaria da segunda página",
    );
    await expect(
      page.getByRole("button", { name: "Anterior", exact: true }),
    ).toBeEnabled();
    await expect(
      page.getByRole("button", { name: "Próxima", exact: true }),
    ).toBeDisabled();
    expect(queries).toEqual(before);
    expect(historyLoads).toBe(0);
  });

test("relato sem origem não oferece link inventado", async ({ page }) => {
  await setup(page, [{ ...issue, source: null }]);
  await issues(page);
  await expect(
    page.getByRole("button", { name: /Abrir check-in de origem/ }),
  ).toHaveCount(0);
  await expect(page.locator(".fleet-issue time")).toContainText("07:46");
});

test("erro de acesso não abre inspeção errada e permite tentar novamente", async ({
  page,
}) => {
  let attempts = 0;
  await page.route("**/api/fleet/issues/1/inspection/", (r) => {
    attempts++;
    return r.fulfill({
      status: 403,
      json: { detail: "Sem permissão para consultar esta inspeção." },
    });
  });
  await setup(page);
  await issues(page);
  const date = page.getByRole("button", { name: /Abrir check-in de origem/ });
  await date.click();
  await expect(
    page.getByText("Sem permissão para consultar esta inspeção.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(date).toBeEnabled();
  await expect(page.locator(".fleet-inspection-history")).toHaveCount(0);
  await date.click();
  await expect.poll(() => attempts).toBe(2);
});

test("resposta atrasada da inspeção não interrompe troca de aba", async ({
  page,
}) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const loading = new Promise<void>((resolve) => {
    started = resolve;
  });
  await page.route("**/api/fleet/issues/1/inspection/", async (r) => {
    started();
    await held;
    await r.fulfill({ json: sourceDetail });
  });
  await setup(page);
  await issues(page);
  await page.getByRole("button", { name: /Abrir check-in de origem/ }).click();
  await loading;
  await page.getByRole("button", { name: "Manutenções", exact: true }).click();
  const response = page.waitForResponse("**/api/fleet/issues/1/inspection/");
  release();
  await response;
  await expect(page.locator(".fleet-inspection-history")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Manutenções", exact: true }),
  ).toHaveClass(/active/);
  await issues(page);
  await expect(
    page.getByRole("button", { name: /Abrir check-in de origem/ }),
  ).toBeEnabled();
});
test("resposta atrasada do histórico não substitui avarias", async ({
  page,
}) => {
  await setup(page);
  let release: () => void = () => {},
    requested = false;
  const waiting = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/api\/fleet\/history\/\?/, async (r) => {
    requested = true;
    await waiting;
    await r.fulfill({ json: { results: [history], next: null } });
  });
  await page
    .getByRole("button", { name: "Histórico da equipe", exact: true })
    .click();
  await expect.poll(() => requested).toBe(true);
  await issues(page);
  const completed = page.waitForResponse((r) =>
    r.url().includes("/api/fleet/history/?"),
  );
  release();
  await completed;
  await expect(page.locator(".fleet-issue")).toContainText(issue.description);
  await expect(
    page.getByText("Técnico do histórico", { exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".fleet-page")).not.toContainText("Invalid Date");
});
test("cancelar preserva relato de resolução e salvar envia versão sem confirmação do navegador", async ({
  page,
}) => {
  let resolved = false,
    writes = 0;
  await setup(page);
  await page.route(/\/api\/fleet\/issues\/\?/, (r) =>
    r.fulfill({
      json: {
        results: [
          resolved
            ? {
                ...issue,
                state: "resolved",
                resolution: "Para-brisa substituído e testado",
                resolved_by: "Gestão QA",
                version: 2,
              }
            : issue,
        ],
        next: null,
      },
    }),
  );
  await page.route("**/api/fleet/issues/1/", (r) => {
    writes++;
    expect(r.request().method()).toBe("PATCH");
    expect(r.request().postDataJSON()).toEqual({
      version: 1,
      state: "resolved",
      resolution: "Para-brisa substituído e testado",
    });
    resolved = true;
    return r.fulfill({ json: { id: 1, version: 2 } });
  });
  page.on("dialog", () => {
    throw new Error("Não usar diálogo do navegador");
  });
  await issues(page);
  const card = page.locator(".fleet-issue");
  await card
    .getByRole("button", { name: "Resolver avaria", exact: true })
    .click();
  await card
    .getByLabel("Resolução da avaria", { exact: true })
    .fill("Para-brisa substituído e testado");
  await card.getByRole("button", { name: "Cancelar", exact: true }).click();
  expect(writes).toBe(0);
  await card
    .getByRole("button", { name: "Resolver avaria", exact: true })
    .click();
  await expect(
    card.getByLabel("Resolução da avaria", { exact: true }),
  ).toHaveValue("Para-brisa substituído e testado");
  await card
    .getByRole("button", { name: "Marcar resolvida", exact: true })
    .click();
  await expect(card.getByText("Resolvida", { exact: true })).toBeVisible();
  await expect(
    card.getByText("Para-brisa substituído e testado", { exact: true }),
  ).toBeVisible();
  await expect(
    card.getByRole("button", { name: "Resolver avaria", exact: true }),
  ).toHaveCount(0);
  expect(writes).toBe(1);
});
test("consulta sem permissões não oferece registro ou resolução", async ({
  page,
}) => {
  await page.route("**/api/bootstrap/", async (r) => {
    const response = await r.fetch();
    const data = await response.json();
    data.user.capabilities.fleet_use = false;
    data.user.capabilities.fleet_maintenance = false;
    await r.fulfill({ json: data });
  });
  await setup(page);
  await issues(page);
  await expect(
    page.getByRole("button", { name: "Relatar avaria", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Resolver avaria", exact: true }),
  ).toHaveCount(0);
});
test("paginação das avarias funciona sem tabela de retirada", async ({
  page,
}) => {
  await setup(page);
  await page.route(/\/api\/fleet\/issues\/\?/, (r) => {
    const second =
      new URL(r.request().url()).searchParams.get("offset") === "50";
    return r.fulfill({
      json: {
        results: [
          second
            ? { ...issue, id: 51, description: "Avaria da segunda página" }
            : issue,
        ],
        next: second ? null : 50,
      },
    });
  });
  await issues(page);
  await page.getByRole("button", { name: "Próxima", exact: true }).click();
  await expect(page.locator(".fleet-issue")).toContainText(
    "Avaria da segunda página",
  );
  await page.getByRole("button", { name: "Anterior", exact: true }).click();
  await expect(page.locator(".fleet-issue")).toContainText(issue.description);
  await expect(
    page.getByRole("columnheader", { name: "Retirada", exact: true }),
  ).toHaveCount(0);
});

test("conflito preserva resolução e atualização usa a versão nova sem fechar o formulário", async ({
  page,
}) => {
  await setup(page);
  let version = 1,
    saved = false;
  await page.route(/\/api\/fleet\/issues\/\?/, (r) =>
    r.fulfill({
      json: {
        results: [
          {
            ...issue,
            version,
            ...(saved
              ? {
                  state: "resolved",
                  resolution: "Correção conferida e concluída",
                  resolved_by: "Gestão QA",
                }
              : {}),
          },
        ],
        next: null,
      },
    }),
  );
  await page.route("**/api/fleet/issues/1/", (r) => {
    const payload = r.request().postDataJSON();
    if (version === 1) {
      version = 2;
      return r.fulfill({
        status: 409,
        json: {
          detail:
            "Registro alterado por outra pessoa. Atualize antes de confirmar.",
        },
      });
    }
    expect(payload.version).toBe(2);
    expect(payload.resolution).toBe("Correção conferida e concluída");
    saved = true;
    return r.fulfill({ json: { id: 1, version: 3 } });
  });
  await issues(page);
  const card = page.locator(".fleet-issue");
  await card
    .getByRole("button", { name: "Resolver avaria", exact: true })
    .click();
  await card
    .getByLabel("Resolução da avaria", { exact: true })
    .fill("Correção conferida e concluída");
  await card
    .getByRole("button", { name: "Marcar resolvida", exact: true })
    .click();
  await expect(card.getByRole("alert")).toContainText("Registro alterado");
  expect(saved).toBe(false);
  await page.getByRole("button", { name: "Atualizar", exact: true }).click();
  await expect(
    card.getByLabel("Resolução da avaria", { exact: true }),
  ).toHaveValue("Correção conferida e concluída");
  await card
    .getByRole("button", { name: "Marcar resolvida", exact: true })
    .click();
  await expect(card.getByText("Resolvida", { exact: true })).toBeVisible();
  expect(saved).toBe(true);
});

test("resolução confirmada após trocar de aba não esvazia o histórico atual", async ({
  page,
}) => {
  await setup(page);
  let issueLoads = 0;
  page.on("request", (r) => {
    if (r.method() === "GET" && r.url().includes("/api/fleet/issues/?"))
      issueLoads++;
  });
  let release: () => void = () => {},
    saving = false;
  const waiting = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/fleet/issues/1/", async (r) => {
    saving = true;
    await waiting;
    await r.fulfill({ json: { id: 1, version: 2 } });
  });
  await issues(page);
  const card = page.locator(".fleet-issue");
  await card
    .getByRole("button", { name: "Resolver avaria", exact: true })
    .click();
  await card
    .getByLabel("Resolução da avaria", { exact: true })
    .fill("Reparo concluído durante consulta de outra aba");
  await card
    .getByRole("button", { name: "Marcar resolvida", exact: true })
    .click();
  await expect.poll(() => saving).toBe(true);
  await page
    .getByRole("button", { name: "Histórico da equipe", exact: true })
    .click();
  await expect(
    page.getByText("Técnico do histórico", { exact: true }),
  ).toBeVisible();
  const refreshed = page.waitForResponse((r) =>
    r.url().endsWith("/api/fleet/"),
  );
  release();
  await refreshed;
  expect(issueLoads).toBe(1);
  await expect(
    page.getByText("Técnico do histórico", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "Retirada", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".fleet-issue")).toHaveCount(0);
});
