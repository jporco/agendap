import { test, expect } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
test("contratos e envio por cliente; equipe independente do perfil", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const clients = await (await page.request.get("/api/clients/")).json();
  const customer = clients[0];
  const users = await (await page.request.get("/api/users/")).json();
  const technician = users.find((u: any) => u.username === "mobileqa");
  const cookies = await page.context().cookies();
  const headers = {
    "X-CSRFToken": cookies.find((c) => c.name === "csrftoken")!.value,
  };
  try {
    await page
      .getByRole("button", { name: "Clientes e contratos", exact: true })
      .click();
    await page
      .getByRole("button", {
        name: `Abrir ${customer.data.name}`,
        exact: true,
      })
      .click();
    const panel = page.getByRole("dialog");
    await panel.getByLabel("Usar os contratos informados pela loja").uncheck();
    await panel.getByLabel("Prestação de serviços", { exact: true }).check();
    await panel
      .getByLabel("Ordem de Serviço ao concluir o atendimento")
      .selectOption("whatsapp");
    await panel.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(panel).toHaveCount(0);
    let saved = await (
      await page.request.get(`/api/clients/${customer.id}/`)
    ).json();
    expect(saved.contract_types).toContain("prestacao");
    expect(saved.client_delivery).toBe("whatsapp");
    await page
      .getByRole("button", {
        name: `Abrir ${customer.data.name}`,
        exact: true,
      })
      .click();
    await expect(
      panel.getByLabel("Prestação de serviços", { exact: true }),
    ).toBeChecked();
    await expect(
      panel.getByLabel("Ordem de Serviço ao concluir o atendimento"),
    ).toHaveValue("whatsapp");
    await page.screenshot({
      path: "../.runtime/qa/client-160.png",
      fullPage: true,
    });
    await panel
      .getByRole("button", { name: "Fechar painel", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Usuários e permissões", exact: true })
      .click();
    await page
      .getByRole("button", { name: `Editar ${technician.name}`, exact: true })
      .click();
    await panel
      .getByRole("combobox", { name: /^Equipe/ })
      .selectOption("administrative");
    await panel.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(panel).toHaveCount(0);
    saved = await (
      await page.request.get(`/api/users/${technician.id}/`)
    ).json();
    expect(saved.specialty).toBe("administrative");
    expect(saved.role).toBe(technician.role);
    expect(saved.is_technician).toBe(true);
  } finally {
    const current = await (
      await page.request.get(`/api/clients/${customer.id}/`)
    ).json();
    await page.request.patch(`/api/clients/${customer.id}/`, {
      headers,
      data: {
        version: current.version,
        contract_types_override: customer.contract_types_override,
        client_delivery: customer.client_delivery,
      },
    });
    await page.request.patch(`/api/users/${technician.id}/`, {
      headers,
      data: { specialty: technician.specialty },
    });
  }
});
