// Standalone module QA: a private Vite instance, mocked API, no App or database.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

const root = fileURLToPath(new URL("../..", import.meta.url));
const artifacts = `${root}/.runtime/batch-136`;
await mkdir(artifacts, { recursive: true });
const server = await createServer({
  configFile: false,
  root: `${root}/frontend`,
  plugins: [react()],
  server: { host: "127.0.0.1", port: 0, fs: { allow: [root] } },
  logLevel: "error",
});
await server.listen();
const port = server.httpServer.address().port;
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || "/usr/bin/chromium",
});
const checks = [],
  errors = [],
  requests = [];
const context = await browser.newContext({
  viewport: { width: 1366, height: 1000 },
  timezoneId: "America/Sao_Paulo",
  acceptDownloads: true,
});
const page = await context.newPage();
page.on("pageerror", (error) => errors.push(error.message));
let delayNext = false;
await page.route("**/api/reporting/**", async (route) => {
  const url = new URL(route.request().url()),
    params = url.searchParams;
  requests.push({ path: url.pathname, params: Object.fromEntries(params) });
  if (url.pathname.endsWith("options/")) {
    const kind = params.get("kind"),
      count = kind === "clients" ? 55 : 3;
    const offset = (Number(params.get("page")) - 1) * 50;
    const options = Array.from(
      { length: Math.min(50, count - offset) },
      (_, i) => ({
        id: offset + i + 1,
        label:
          kind === "clients"
            ? `Cliente ${offset + i + 1} Unidade QA com nome completo`
            : `Opção ${offset + i + 1}`,
      }),
    );
    return route.fulfill({
      json: {
        results: options,
        count,
        page: Number(params.get("page")),
        pages: Math.ceil(count / 50),
      },
    });
  }
  if (url.pathname.endsWith("preview/")) {
    if (delayNext) {
      delayNext = false;
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
    const excluded = (params.get("exclude_orders") || "")
      .split(",")
      .filter(Boolean);
    const none = ["services", "technicians", "vehicles", "clients"].some(
      (key) => params.get(key) === "",
    );
    const total = none ? 0 : 55 - excluded.length;
    const n = Number(params.get("page"));
    const rows = Array.from(
      { length: none ? 0 : n === 1 ? 50 : 5 },
      (_, i) => {
        const id = (n - 1) * 50 + i + 1;
        return {
          id,
          identifier: String(26000 + id).padStart(7, "0"),
          client: `Cliente ${id} Unidade QA`,
          starts_at: "2037-01-05T10:00:00-03:00",
          status: "completed",
          request: "Solicitação do cliente com texto completo e acentuação.",
          resolution: "Serviço realizado, testes concluídos.",
          recipient_name: "Recebedor QA",
          excluded: excluded.includes(String(id)),
        };
      },
    );
    return route.fulfill({
      json: {
        summary: {
          total,
          clients: 55,
          services: 3,
          technicians: 3,
          vehicles: 3,
          statuses: { scheduled: 0, completed: total },
        },
        count: none ? 0 : 55,
        page: n,
        pages: none ? 1 : 2,
        results: rows,
        internal_csv: true,
      },
    });
  }
  const csv = url.pathname.endsWith("csv/");
  return route.fulfill({
    status: 200,
    contentType: csv ? "text/csv" : "application/pdf",
    headers: {
      "Content-Disposition": `attachment; filename="qa.${csv ? "csv" : "pdf"}"`,
    },
    body: csv ? "OS;Cliente\n0026001;QA" : "%PDF-1.7\nQA",
  });
});
const waitReady = async () => {
  await page.getByRole("button", { name: "Gerar PDF", exact: true }).waitFor();
  await page.waitForFunction(
    () => !document.querySelector(".reports-actions button").disabled,
  );
};
try {
  await page.goto(`http://127.0.0.1:${port}/@fs${artifacts}/reports-harness.html`);
  await page.getByRole("button", { name: "Gerar PDF", exact: true }).waitFor();
  assert.equal(
    await page.getByRole("button", { name: "Gerar PDF", exact: true }).isDisabled(),
    true,
  );
  assert.equal(
    await page.getByRole("button", { name: "Selecionar clientes específicos", exact: true }).count(),
    1,
  );
  assert.equal(await page.locator(".reports-picker-trigger").count(), 4);
  const triggers = await page.locator(".reports-picker-trigger").allTextContents();
  assert.deepEqual(triggers.slice(0, 3).map((t) => t.trim()), [
    "Nenhum",
    "Nenhum",
    "Todos",
  ]);
  assert.equal(await page.getByLabel("Situação", { exact: true }).inputValue(), "completed");
  checks.push("Defaults: serviços/técnicos vazios; carros todos; situação concluído");

  for (const label of ["Serviços", "Técnicos", "Carros"]) {
    await page
      .locator(".field")
      .filter({ has: page.locator("span", { hasText: label }) })
      .getByRole("button")
      .first()
      .click();
    const dialog = page.getByRole("dialog", { name: label });
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "Selecionar todos", exact: true }).click();
    await dialog.getByRole("button", { name: "OK", exact: true }).click();
  }
  await waitReady();
  assert.equal(
    await page.getByRole("button", { name: "PDF por cliente", exact: true }).isDisabled(),
    true,
  );
  checks.push("After selecting all dimensions, preview ready; per-client PDF still needs one client");

  await page
    .getByRole("button", { name: "Selecionar clientes específicos", exact: true })
    .click();
  const clients = page.getByRole("dialog", { name: "Clientes" });
  await clients.waitFor();
  await clients.locator(".reports-options input").first().waitFor();
  await clients.locator(".reports-options input").first().check();
  await clients.getByRole("button", { name: "OK", exact: true }).click();
  await waitReady();
  assert.equal(
    await page.getByRole("button", { name: "PDF por cliente", exact: true }).isEnabled(),
    true,
  );
  checks.push("Client picker with search/checkboxes applies one client and enables PDF por cliente");

  await page.getByRole("button", { name: "1 cliente", exact: true }).click();
  await clients.waitFor();
  await clients.getByRole("button", { name: "Selecionar todos", exact: true }).click();
  await clients.locator(".reports-options input").first().uncheck();
  await clients.getByRole("button", { name: "OK", exact: true }).click();
  await waitReady();
  assert.equal(requests.at(-1).params.exclude_clients, "1");
  checks.push("All-except exclusion still supported via Selecionar todos + uncheck");

  await page.getByRole("checkbox", { name: "Incluir O.S. 0026001", exact: true }).uncheck();
  await waitReady();
  assert.equal(requests.at(-1).params.exclude_orders, "1");
  await page.locator(".reports-page > .reports-pagination").getByRole("button", { name: "Próxima" }).click();
  await waitReady();
  assert.equal(requests.at(-1).params.exclude_orders, "1");
  assert.equal(requests.at(-1).params.page, "2");
  checks.push("Individual order exclusions persist across preview pages");

  const previewParams = requests.filter((r) => r.path.endsWith("preview/")).at(-1).params;
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exportar CSV", exact: true }).click();
  await downloadEvent;
  const exportParams = requests.filter((r) => r.path.endsWith("csv/")).at(-1).params;
  assert.deepEqual({ ...exportParams, page: "1" }, { ...previewParams, page: "1" });
  checks.push("CSV download receives preview filters");

  await page.getByLabel("Modelo", { exact: true }).selectOption("complete");
  await waitReady();
  assert.equal(
    await page.getByRole("button", { name: "Exportar CSV interno", exact: true }).isEnabled(),
    true,
  );
  checks.push("Complete model exposes internal CSV");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
    window.scrollTo(0, 0);
  });
  await page.screenshot({ path: `${artifacts}/reports-mobile-dark.png`, fullPage: false });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    true,
  );
  checks.push("390px mobile dark layout has no horizontal overflow");

  delayNext = true;
  await page.getByLabel("Situação", { exact: true }).selectOption("scheduled");
  await page.waitForTimeout(350);
  await page.evaluate(() => window.reportAuthorization(false));
  await page.waitForTimeout(1000);
  assert.equal(await page.locator(".reports-page").count(), 0);
  checks.push("Authorization revocation unmounts the generator");
} catch (error) {
  errors.push(String(error));
  await page.screenshot({ path: `${artifacts}/reports-ui-failure.png`, fullPage: true }).catch(() => {});
} finally {
  await writeFile(
    `${artifacts}/reports-ui-evidence.json`,
    JSON.stringify({ checks, errors, requests: requests.slice(-8) }, null, 2),
  );
  await browser.close();
  await server.close();
}
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(checks.map((c) => `ok: ${c}`).join("\n"));
