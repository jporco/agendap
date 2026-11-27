import { test, expect } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
test("global contracts source, editable local types and no duplicate client categories", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const settings = await (await page.request.get("/api/settings/")).json();
  const session = await (await page.request.get("/api/session/")).json();
  const headers = { "X-CSRFToken": session.csrf };
  const clients = await (await page.request.get("/api/clients/")).json();
  const client = clients.find((c: any) => c.code === "QA-ANDROID");
  const typeName = `Contrato de manutenção QA 180 ${Date.now()}`;
  let kind: any;
  try {
    await page
      .getByRole("button", { name: "Configurações", exact: true })
      .click();
    await page.getByRole("button", { name: "Contratos", exact: true }).click();
    await page.getByLabel("Contratos definidos por").selectOption("local");
    await page
      .getByRole("button", { name: "Salvar", exact: true })
      .first()
      .click();
    await expect
      .poll(
        async () =>
          (await (await page.request.get("/api/settings/")).json())
            .contract_source,
      )
      .toBe("local");
    await page.getByLabel("Novo tipo", { exact: true }).fill(typeName);
    await page
      .getByRole("button", { name: "Salvar", exact: true })
      .last()
      .click();
    await expect(
      page.getByRole("cell", {
        name: typeName,
        exact: true,
      }),
    ).toBeVisible();
    kind = (await (await page.request.get("/api/contract-types/")).json()).find(
      (t: any) => t.name === typeName,
    );
    await page
      .getByRole("button", { name: "Clientes e contratos", exact: true })
      .click();
    await page
      .getByRole("button", { name: `Abrir ${client.data.name}`, exact: true })
      .click();
    await page.getByRole("button", { name: /^Contratos \(/ }).click();
    await page.getByLabel(typeName).check();
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.getByText(typeName, { exact: true })).toBeVisible();
    await page.request.patch("/api/settings/", {
      headers,
      data: { contract_source: "api" },
    });
    await page.reload();
    await page
      .getByRole("button", { name: "Clientes e contratos", exact: true })
      .click();
    await page
      .getByRole("button", { name: `Abrir ${client.data.name}`, exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: /^Contratos \(/ }),
    ).toHaveCount(0);
    await expect(
      page.getByText("Usar os contratos informados pela loja", { exact: true }),
    ).toHaveCount(0);
    await page.screenshot({
      path: "../.runtime/qa/contracts-180.png",
      fullPage: true,
    });
  } finally {
    if (kind) {
      await page.request.patch("/api/settings/", {
        headers,
        data: { contract_source: "local" },
      });
      const current = await (
        await page.request.get(`/api/clients/${client.id}/`)
      ).json();
      await page.request.patch(`/api/clients/${client.id}/`, {
        headers,
        data: {
          version: current.version,
          local_contract_types: client.local_contract_types || [],
        },
      });
      await page.request.delete(`/api/contract-types/${kind.id}/`, { headers });
    }
    await page.request.patch("/api/settings/", {
      headers,
      data: { contract_source: settings.contract_source },
    });
  }
});
