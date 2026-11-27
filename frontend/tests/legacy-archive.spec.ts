import { test, expect } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:8021" });

async function openArchive(page: any, theme = "dark") {
  await page.route("**/api/dispatch-notices/",(r:any)=>r.fulfill({json:[]}));
  await page.route("**/api/team-messages/alerts/",(r:any)=>r.fulfill({json:{results:[],has_more:false}}));
  await page.goto("/");
  await page.evaluate(
    (value: string) => localStorage.setItem("agenda-theme", value),
    theme,
  );
  await page.reload();
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Agendar", exact: true }),
  ).toBeVisible();
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.count()) await menu.click();
  await page
    .getByRole("button", { name: "Ordens de Serviço", exact: true })
    .click();
  await page
    .getByRole("tab", {
      name: "Sistema antigo (01/06/2024 – 10/10/2026)",
      exact: true,
    })
    .click();
  await expect(page.locator(".legacy-archive tbody tr")).toHaveCount(50);
}

for (const theme of ["light", "dark"]) {
  test(`arquivo histórico, paginação, filtros e PDF privado em ${theme}`, async ({
    page,
  }, testInfo) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openArchive(page, theme);
    const archive = page.getByRole("region", {
      name: "Arquivo do sistema antigo",
    });
    await expect(archive).toContainText("6.808 O.S.");
    await expect(archive.locator("tbody tr").first()).toContainText("80975256");
    await archive
      .getByRole("button", { name: "Próxima página", exact: true })
      .click();
    await expect(archive).toContainText("Página 2 de 137");
    await expect(archive.locator("tbody tr")).toHaveCount(50);
    await archive.getByLabel("Cliente", { exact: true }).fill("NICOLINI");
    await archive
      .getByRole("combobox", { name: "Técnico", exact: true })
      .selectOption("Elias Garcia Silva");
    await expect(archive).toContainText("Página 1 de");
    await expect
      .poll(async () => {
        const cells = await archive.locator("tbody tr").allTextContents();
        return (
          cells.length > 0 &&
          cells.every(
            (text: string) =>
              /NICOLINI/i.test(text) && text.includes("Elias Garcia Silva"),
          )
        );
      })
      .toBeTruthy();
    await archive
      .getByRole("button", { name: "Limpar filtros", exact: true })
      .click();
    await archive.getByLabel("Pesquisar", { exact: true }).fill("43242703");
    await expect(archive.locator("tbody tr")).toHaveCount(1);
    await expect(archive.locator("tbody tr")).toContainText("01/06/2024");
    const href = await archive
      .getByRole("link", { name: "Abrir O.S.", exact: true })
      .getAttribute("href");
    const pdf = await page.request.get(href!);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()["content-type"]).toContain("application/pdf");
    expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
    const download = page.waitForEvent("download");
    await archive.getByRole("link", { name: "Baixar", exact: true }).click();
    expect((await download).suggestedFilename()).toBe("Auvo-OS-43242703.pdf");
    const original = await archive
      .getByRole("link", { name: /Lote original/ })
      .getAttribute("href");
    const batch = await page.request.get(original!.split("#")[0]);
    expect(batch.status()).toBe(200);
    expect(Number(batch.headers()["content-length"])).toBeGreaterThan(
      (await pdf.body()).length,
    );
    await page.screenshot({
      path: testInfo.outputPath(`archive-${theme}.png`),
      fullPage: true,
    });
    await page.getByRole("tab", { name: "Operação", exact: true }).click();
    await expect(page.locator(".report-metrics")).toBeVisible();
    await expect(page.locator(".legacy-archive")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test("inclusive dates, statuses, full-text content and empty results", async ({
  page,
}) => {
  await openArchive(page);
  const archive = page.locator(".legacy-archive");
  await archive.getByLabel("De", { exact: true }).fill("2024-06-01");
  await archive.getByLabel("Até", { exact: true }).fill("2024-06-01");
  await expect
    .poll(async () => {
      const cells = await archive.locator("tbody tr").allTextContents();
      return (
        cells.length > 0 &&
        cells.every((text: string) => text.includes("01/06/2024"))
      );
    })
    .toBeTruthy();
  await archive
    .getByRole("combobox", { name: "Status no documento", exact: true })
    .selectOption("Finalizada manualmente");
  await archive.getByLabel("Pesquisar", { exact: true }).fill("impressora");
  await expect(archive.locator("tbody tr").first()).toBeVisible();
  await archive
    .getByLabel("Pesquisar", { exact: true })
    .fill("inexistenteXYZ12345");
  await expect(
    archive.getByText("Nenhuma O.S. corresponde aos filtros", { exact: true }),
  ).toBeVisible();
  await archive.getByLabel("De", { exact: true }).fill("2026-10-10");
  await expect(archive).toContainText(
    "A data inicial deve ser anterior ou igual à data final.",
  );
});

test("narrow layout keeps archive usable without document-level horizontal overflow", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await openArchive(page, "light");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Ocultar menu", exact: true }).click();
  await expect(page.locator(".sidebar")).toHaveCSS("width", "0px");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
  await page.screenshot({
    path: testInfo.outputPath("archive-narrow.png"),
    fullPage: true,
  });
});
