import { test, expect } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:8021" });
test("O.S. settings hide execution by default and save without changing other sections", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Agendar", exact: true }),
  ).toBeVisible();
  const old = await (await page.request.get("/api/settings/")).json();
  const headers = {
    "X-CSRFToken": (await (await page.request.get("/api/session/")).json())
      .csrf,
  };
  try {
    await page.request.patch("/api/settings/", {
      headers,
      data: { client_report_options: {} },
    });
    await page.reload();
    await page
      .getByRole("button", { name: "Configurações", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "Categorias de configuração" })
      .getByRole("button", { name: "Ordens de Serviço", exact: true })
      .click();
    const client = page.locator("details").filter({
      has: page.locator("summary", {
        hasText: "Seções padrão da ordem de serviço do cliente",
      }),
    });
    await client.locator("summary").click();
    const option = client.getByLabel("Tempo de execução", { exact: true });
    await expect(option).not.toBeChecked();
    await expect(
      client.getByLabel("Solicitação do cliente", { exact: true }),
    ).toBeChecked();
    await expect(
      client.getByText(/Tempo de execução.*desativado por padrão/),
    ).toBeVisible();
    for (const enabled of [true, false]) {
      await option.setChecked(enabled);
      await page
        .locator(".settings-form")
        .getByRole("button", { name: "Salvar", exact: true })
        .click();
      await expect
        .poll(
          async () =>
            (await (await page.request.get("/api/settings/")).json())
              .client_report_options.times,
        )
        .toBe(enabled);
      const saved = await (await page.request.get("/api/settings/")).json();
      expect(saved.internal_report_options).toEqual(
        old.internal_report_options,
      );
      expect(saved.require_signature).toBe(old.require_signature);
      await page.reload();
      await page
        .getByRole("button", { name: "Configurações", exact: true })
        .click();
      await page
        .getByRole("navigation", { name: "Categorias de configuração" })
        .getByRole("button", { name: "Ordens de Serviço", exact: true })
        .click();
      await client.locator("summary").click();
      await expect(option).toBeChecked({ checked: enabled });
    }
    await page.screenshot({
      path: "../.runtime/qa/service-order/settings.png",
      fullPage: true,
    });
  } finally {
    await page.request.patch("/api/settings/", {
      headers,
      data: { client_report_options: old.client_report_options },
    });
  }
});
