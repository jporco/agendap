import { expect, test, type Page } from "@playwright/test";
import { photoAppointment, photoRows } from "./harness/photos136-data";

// SVG bytes are test transport only; the production component uses authenticated JPEGs.
const picture =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#145ed7"/></svg>';
const uploadedPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jM9sAAAAASUVORK5CYII=",
  "base64",
);

async function fixture(page: Page, query = "") {
  const rows = structuredClone(photoRows);
  const requests: { method: string; url: string; body: any }[] = [];
  let fullDenied = false;
  let thumbnailDenied = false;
  let conflict = false;
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const body = ["PATCH", "DELETE"].includes(method)
      ? request.postDataJSON()
      : null;
    requests.push({ method, url: url.pathname + url.search, body });
    if (url.pathname === "/api/appointments/136/attachments/") {
      if (method === "POST")
        rows.push({
          ...rows[1],
          id: 13606,
          name: "Foto 6",
          category: "during",
          url: "/api/attachments/13606/file/",
        });
      return route.fulfill({ json: rows });
    }
    if (url.pathname === "/api/appointments/136/")
      return route.fulfill({ json: photoAppointment });
    const match = url.pathname.match(/^\/api\/attachments\/(\d+)\/file\/$/);
    if (!match)
      throw new Error(`Unexpected API request: ${method} ${url.pathname}`);
    const row = rows.find((entry) => entry.id === Number(match[1]));
    if (method === "PATCH" || method === "DELETE") {
      if (conflict) {
        if (row) {
          row.version++;
          row.description = "Descrição concorrente";
        }
        return route.fulfill({
          status: 409,
          json: { detail: "Anexo alterado. Confira a lista novamente." },
        });
      }
      if (!row || (method === "PATCH" ? !row.can_edit : !row.can_remove))
        return route.fulfill({
          status: 403,
          json: { detail: "Sem permissão." },
        });
      expect(body.version).toBe(row.version);
      if (method === "DELETE") {
        rows.splice(rows.indexOf(row), 1);
        return route.fulfill({ status: 204 });
      }
      row.description = body.description.trim();
      row.name = row.description || "Foto 2";
      row.version++;
      return route.fulfill({
        json: {
          id: row.id,
          description: row.description,
          name: row.name,
          version: row.version,
        },
      });
    }
    if (url.searchParams.has("thumbnail") ? thumbnailDenied : fullDenied)
      return route.fulfill({ status: 403, body: "Forbidden" });
    return route.fulfill({
      contentType: "image/svg+xml",
      body: picture,
      headers: { "Cache-Control": "no-store" },
    });
  });
  await page.goto(`/tests/harness/photos136.html${query}`);
  await expect(
    page.getByRole("dialog", { name: "Atendimento de teste", exact: true }),
  ).toBeVisible();
  return {
    rows,
    requests,
    denyFull: (value: boolean) => {
      fullDenied = value;
    },
    denyThumbnails: () => {
      thumbnailDenied = true;
    },
    conflict: () => {
      conflict = true;
    },
  };
}

test("grupos compactos, URLs privadas e nenhum original antes de abrir", async ({
  page,
}) => {
  const { requests } = await fixture(page);
  const headings = page.locator(".attachment-gallery-group h3");
  await expect(headings).toHaveText([
    "Fotos do agendamentoReferência · 1",
    "Antes do atendimento1",
    "Durante o atendimento1",
    "Depois do atendimento1",
    "Fotos e anexos anteriores1",
  ]);
  await expect(
    page.locator('.attachment-gallery img[loading="lazy"][decoding="async"]'),
  ).toHaveCount(4);
  expect(
    requests.filter(
      (row) => row.url.includes("/file/") && !row.url.includes("thumbnail=1"),
    ),
  ).toEqual([]);
  expect(
    await page.locator('.attachment-gallery [target="_blank"]').count(),
  ).toBe(0);
  await expect(
    page.getByRole("link", { name: "Baixar documento: Documento anterior" }),
  ).toHaveAttribute("download", "");
  for (const box of await page.locator(".attachment-gallery-preview").all())
    expect((await box.boundingBox())!.height).toBeLessThanOrEqual(105);
});

test("miniaturas fora da tela só são requisitadas ao aproximar da galeria", async ({
  page,
}) => {
  const { requests } = await fixture(page, "?offscreen=1");
  expect(requests.filter((row) => row.url.includes("thumbnail=1"))).toEqual([]);
  await page
    .getByRole("button", { name: "Visualizar foto: Foto 1", exact: true })
    .scrollIntoViewIfNeeded();
  await expect
    .poll(
      () => requests.filter((row) => row.url.includes("thumbnail=1")).length,
    )
    .toBeGreaterThan(0);
});

test("visualizador mantém foco, teclado, descrição e atendimento sem nova aba", async ({
  page,
  context,
}) => {
  const { requests } = await fixture(page);
  const opener = page.getByRole("button", {
    name: "Visualizar foto: Foto 1",
    exact: true,
  });
  await opener.focus();
  await page.keyboard.press("Enter");
  const viewer = page.locator("dialog.attachment-viewer");
  await expect(viewer).toBeVisible();
  await expect(
    viewer.getByRole("button", { name: "Fechar visualizador" }),
  ).toBeFocused();
  await expect(
    viewer.getByRole("button", { name: "Aumentar zoom" }),
  ).toBeEnabled();
  await page.keyboard.press("+");
  await expect(viewer.getByLabel("Zoom", { exact: true })).toHaveText("125%");
  await page.keyboard.press("r");
  await expect(viewer.locator("img")).toHaveAttribute(
    "style",
    /rotate\(90deg\)/,
  );
  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByRole("heading")).toHaveText("Foto 2");
  await expect(viewer.locator("footer p")).toHaveText(photoRows[1].description);
  await expect(viewer.getByLabel("Zoom", { exact: true })).toHaveText("100%");
  await expect(viewer.locator(".attachment-viewer-angle")).toHaveText("0°");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(viewer.getByRole("heading")).toHaveText("Foto 4");
  // Forward/back Tab never escapes the native modal, including at the boundaries.
  for (let step = 0; step < 15; step++) {
    await page.keyboard.press(step < 8 ? "Tab" : "Shift+Tab");
    expect(
      await viewer.evaluate((element) =>
        element.contains(document.activeElement),
      ),
    ).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(
    page.getByRole("dialog", { name: "Atendimento de teste", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Envios de formulário")).toHaveText("0");
  expect(context.pages()).toHaveLength(1);
  expect(
    new Set(
      requests.filter((row) => /\/file\/$/.test(row.url)).map((row) => row.url),
    ),
  ).toEqual(new Set([photoRows[0].url, photoRows[1].url, photoRows[3].url]));
});

test("zoom limitado, rotação completa e reset sem alterar arquivos", async ({
  page,
}) => {
  const { requests } = await fixture(page);
  await page
    .getByRole("button", { name: "Visualizar foto: Foto 1", exact: true })
    .click();
  const viewer = page.locator(".attachment-viewer");
  const zoomIn = viewer.getByRole("button", { name: "Aumentar zoom" });
  await expect(zoomIn).toBeEnabled();
  for (let i = 0; i < 12; i++) await zoomIn.click();
  await expect(zoomIn).toBeDisabled();
  await expect(viewer.getByLabel("Zoom", { exact: true })).toHaveText("400%");
  for (let i = 0; i < 4; i++)
    await viewer.getByRole("button", { name: "Girar 90 graus" }).click();
  await expect(viewer.locator(".attachment-viewer-angle")).toHaveText("0°");
  const viewport = viewer.locator(".attachment-viewer-viewport");
  expect(
    await viewport.evaluate(
      (element) => element.scrollWidth > element.clientWidth,
    ),
  ).toBe(true);
  await viewport.evaluate((element) => {
    element.scrollLeft = element.scrollWidth;
    element.scrollTop = element.scrollHeight;
  });
  await viewer.getByRole("button", { name: "Ajustar à janela" }).click();
  await expect(viewer.getByLabel("Zoom", { exact: true })).toHaveText("100%");
  await expect(
    viewer.getByRole("button", { name: "Diminuir zoom" }),
  ).toBeDisabled();
  expect(requests.every((row) => row.method === "GET")).toBe(true);
});

test("falha de acesso não abre outra URL e permite nova tentativa", async ({
  page,
}) => {
  const state = await fixture(page);
  state.denyFull(true);
  await page
    .getByRole("button", { name: "Visualizar foto: Foto 1", exact: true })
    .click();
  const viewer = page.locator(".attachment-viewer");
  await expect(viewer.getByRole("alert")).toContainText("permissão de acesso");
  await expect(
    viewer.getByRole("button", { name: "Aumentar zoom" }),
  ).toBeDisabled();
  state.denyFull(false);
  await viewer.getByRole("button", { name: "Tentar novamente" }).click();
  await expect(
    viewer.getByRole("button", { name: "Aumentar zoom" }),
  ).toBeEnabled();
  expect(
    state.requests
      .filter(
        (row) => !row.url.includes("thumbnail") && row.url.includes("/file/"),
      )
      .every((row) => row.url === photoRows[0].url),
  ).toBe(true);
});

test("miniatura indisponível mantém acesso ao visualizador", async ({
  page,
}) => {
  const state = await fixture(page);
  state.denyThumbnails();
  await page.reload();
  await expect(page.locator(".attachment-gallery-unavailable")).toHaveCount(4);
  await page
    .getByRole("button", { name: "Visualizar foto: Foto 1", exact: true })
    .click();
  await expect(
    page
      .locator(".attachment-viewer")
      .getByRole("button", { name: "Aumentar zoom" }),
  ).toBeEnabled();
});

test("foto única sem descrição mantém navegação desabilitada", async ({
  page,
}) => {
  await fixture(page, "?single=1");
  await page
    .getByRole("button", { name: "Visualizar foto: Foto 1", exact: true })
    .click();
  const viewer = page.locator(".attachment-viewer");
  await expect(viewer.locator("footer p")).toHaveText("Sem descrição.");
  await expect(
    viewer.getByRole("button", { name: "Foto anterior", exact: true }),
  ).toBeDisabled();
  await expect(
    viewer.getByRole("button", { name: "Próxima foto", exact: true }),
  ).toBeDisabled();
});

test("permissões de editar e retirar são independentes e leitura não oferece ações", async ({
  page,
}) => {
  await fixture(page);
  const articles = page.locator(".attachment-gallery article");
  await expect(
    articles.nth(0).getByRole("button", { name: "Editar descrição" }),
  ).toHaveCount(0);
  await expect(
    articles.nth(0).getByRole("button", { name: "Retirar", exact: true }),
  ).toBeVisible();
  await expect(
    articles.nth(1).getByRole("button", { name: "Editar descrição" }),
  ).toBeVisible();
  await expect(
    articles.nth(1).getByRole("button", { name: "Retirar", exact: true }),
  ).toHaveCount(0);
  await expect(
    articles.nth(2).locator(".attachment-gallery-actions"),
  ).toHaveCount(0);
  await page.goto("/tests/harness/photos136.html?readonly=1");
  await expect(page.locator(".attachment-gallery article")).toHaveCount(5);
  await expect(page.locator(".attachment-gallery-actions")).toHaveCount(0);
});

test("edição envia versão e CSRF, renova descrição e visualizador", async ({
  page,
  context,
}) => {
  await context.addCookies([
    {
      name: "csrftoken",
      value: "ui-fixture-token",
      url: test.info().project.use.baseURL as string,
    },
  ]);
  const { requests } = await fixture(page);
  await page
    .locator(".attachment-gallery article")
    .nth(1)
    .getByRole("button", { name: "Editar descrição" })
    .click();
  const editor = page.getByRole("dialog", {
    name: "Editar descrição",
    exact: true,
  });
  await expect(
    editor.getByRole("button", { name: "Cancelar", exact: true }),
  ).toBeFocused();
  await editor.getByLabel("Descrição do anexo").fill("Impressora limpa");
  const saving = page.waitForRequest((request) => request.method() === "PATCH");
  await editor.getByRole("button", { name: "Salvar descrição" }).click();
  expect((await saving).headers()["x-csrftoken"]).toBe("ui-fixture-token");
  await expect(editor).toHaveCount(0);
  expect(requests.find((row) => row.method === "PATCH")).toMatchObject({
    url: photoRows[1].url,
    body: { version: 7, description: "Impressora limpa" },
  });
  await page
    .getByRole("button", {
      name: "Visualizar foto: Impressora limpa",
      exact: true,
    })
    .click();
  await expect(page.locator(".attachment-viewer footer p")).toHaveText(
    "Impressora limpa",
  );
});

test("conflito preserva rascunho, atualiza versão e impede repetição silenciosa", async ({
  page,
}) => {
  const state = await fixture(page);
  state.conflict();
  await page
    .locator(".attachment-gallery article")
    .nth(1)
    .getByRole("button", { name: "Editar descrição" })
    .click();
  const editor = page.getByRole("dialog", {
    name: "Editar descrição",
    exact: true,
  });
  await editor.getByLabel("Descrição do anexo").fill("Meu rascunho");
  await editor.getByRole("button", { name: "Salvar descrição" }).click();
  await expect(editor.getByRole("alert")).toContainText("Anexo alterado");
  await expect(editor.getByLabel("Descrição do anexo")).toHaveValue(
    "Meu rascunho",
  );
  await expect(
    editor.getByRole("button", { name: "Salvar descrição" }),
  ).toBeDisabled();
  expect(state.requests.filter((row) => row.method === "PATCH")).toHaveLength(
    1,
  );
  await editor.getByRole("button", { name: "Cancelar", exact: true }).click();
  await page
    .locator(".attachment-gallery article")
    .nth(1)
    .getByRole("button", { name: "Editar descrição" })
    .click();
  await expect(page.getByLabel("Descrição do anexo")).toHaveValue(
    "Descrição concorrente",
  );
});

test("retirada exige confirmação com foco seguro e mantém os demais anexos", async ({
  page,
}) => {
  const { requests } = await fixture(page);
  const remove = page
    .locator(".attachment-gallery article")
    .first()
    .getByRole("button", { name: "Retirar", exact: true });
  await remove.click();
  const confirm = page.getByRole("dialog", {
    name: "Retirar anexo",
    exact: true,
  });
  await expect(
    confirm.getByRole("button", { name: "Cancelar", exact: true }),
  ).toBeFocused();
  await confirm.getByRole("button", { name: "Cancelar", exact: true }).click();
  expect(requests.filter((row) => row.method === "DELETE")).toHaveLength(0);
  await remove.click();
  await confirm.getByRole("button", { name: "Confirmar retirada" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(page.locator(".attachment-gallery article")).toHaveCount(4);
  expect(requests.find((row) => row.method === "DELETE")).toMatchObject({
    url: photoRows[0].url,
    body: { version: 7 },
  });
});

test("conclusão compartilha galeria e atualiza contagem após envio e retirada", async ({
  page,
}) => {
  await fixture(page, "?execution=1");
  await expect(page.getByLabel("Contagem de evidências")).toHaveText("3");
  await page.locator('input[type="file"]').first().setInputFiles({
    name: "fixture.png",
    mimeType: "image/png",
    buffer: uploadedPng,
  });
  await expect(page.getByLabel("Pendências de fotos")).toHaveText("true");
  await page
    .getByRole("button", { name: "Enviar 1 foto(s)", exact: true })
    .click();
  await expect(page.getByLabel("Contagem de evidências")).toHaveText("4");
  await expect(page.getByLabel("Pendências de fotos")).toHaveText("false");
  await page
    .locator(".attachment-gallery article")
    .filter({ hasText: "Foto 4" })
    .getByRole("button", { name: "Retirar", exact: true })
    .click();
  await page.getByRole("button", { name: "Confirmar retirada" }).click();
  await expect(page.getByLabel("Contagem de evidências")).toHaveText("3");
});

for (const theme of ["light", "dark"])
  for (const width of [390, 1280]) {
    test(`layout e foco visível ${theme} ${width}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await fixture(page, `?theme=${theme}`);
      expect(
        await page
          .locator(".panel-body")
          .evaluate((element) => element.scrollWidth <= element.clientWidth),
      ).toBe(true);
      await page
        .getByRole("button", { name: "Visualizar foto: Foto 1", exact: true })
        .click();
      const viewer = page.locator(".attachment-viewer");
      await expect(
        viewer.getByRole("button", { name: "Aumentar zoom" }),
      ).toBeEnabled();
      const bounds = (await viewer.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
      expect(
        await viewer.evaluate(
          (element) => element.scrollWidth <= element.clientWidth,
        ),
      ).toBe(true);
      await viewer.screenshot({
        path: info.outputPath(`gallery-${theme}-${width}.png`),
      });
    });
  }

test("roda sobre a foto amplia e reduz sem rolar o fundo", async ({ page }) => {
  await fixture(page);
  await page.getByRole("button", { name: "Visualizar foto: Foto 1", exact: true }).click();
  const viewer = page.locator(".attachment-viewer");
  const image = viewer.locator("img");
  const zoom = viewer.getByLabel("Zoom", { exact: true });
  await expect(viewer.getByRole("button", { name: "Aumentar zoom" })).toBeEnabled();
  const scroll = await page.evaluate(() => scrollY);
  await image.hover();
  await page.mouse.wheel(0, -140);
  await expect(zoom).toHaveText("125%");
  await image.hover();
  await page.mouse.wheel(0, 140);
  await expect(zoom).toHaveText("100%");
  expect(await page.evaluate(() => scrollY)).toBe(scroll);
});
