import { test, expect } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:8021" });
async function login(page: any) {
  await page.goto("/?date=2030-06-03");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Agendar", exact: true }),
  ).toBeVisible();
}

test("document policy starts optional, saves and survives reload independently from signature", async ({
  page,
}) => {
  await login(page);
  const old = await (await page.request.get("/api/settings/")).json();
  const headers = {
    "X-CSRFToken": (await (await page.request.get("/api/session/")).json())
      .csrf,
  };
  try {
    await page
      .getByRole("button", { name: "Configurações", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Aplicativo e conclusão", exact: true })
      .click();
    const option = page.getByLabel(
      "Exigir documento do recebedor (CPF/RG/CNPJ)",
      { exact: true },
    );
    await expect(option).not.toBeChecked();
    for (const required of [true, false]) {
      await option.setChecked(required);
      await page.getByRole("button", { name: "Salvar", exact: true }).click();
      await expect
        .poll(
          async () =>
            (await (await page.request.get("/api/settings/")).json())
              .require_recipient_document,
        )
        .toBe(required);
      const saved = await (await page.request.get("/api/settings/")).json();
      expect(saved.require_signature).toBe(old.require_signature);
      await page.reload();
      await page
        .getByRole("button", { name: "Configurações", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Aplicativo e conclusão", exact: true })
        .click();
      await expect(option).toBeChecked({ checked: required });
    }
    for (const theme of ["light", "dark"]) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      await page.screenshot({
        path: test.info().outputPath(`document-settings-${theme}.png`),
        fullPage: true,
      });
    }
  } finally {
    expect(
      (
        await page.request.patch("/api/settings/", {
          headers,
          data: { require_recipient_document: old.require_recipient_document },
        })
      ).status(),
    ).toBe(200);
  }
});

test("web completion follows downloaded recipient document policy", async ({
  page,
}) => {
  await login(page);
  const boot = await (await page.request.get("/api/bootstrap/")).json();
  const tech = boot.directory.find((row: any) => row.name === "Android QA");
  boot.user.id = tech.id;
  boot.user.capabilities.execute_appointments = true;
  await page.route("**/api/bootstrap/", (route) =>
    route.fulfill({ json: boot }),
  );
  for (const required of [false, true]) {
    const job = {
      id: 998190,
      identifier: "QAdocument",
      version: 1,
      status: "working",
      client_name: "Cliente QA",
      client_code: "QA",
      client_address: "Rua QA",
      technician: tech.id,
      technician_name: tech.name,
      technician_color: tech.color,
      starts_at: "2030-06-03T09:00:00-03:00",
      ends_at: "2030-06-03T10:00:00-03:00",
      occupied_until: "2030-06-03T10:00:00-03:00",
      work_started_at: "2030-06-03T09:00:00-03:00",
      created_at: "2030-06-03T08:00:00-03:00",
      creator_name: "QA",
      service_name: "Serviço QA",
      description: "Verificar equipamento",
      price: "0",
      attachment_count: 0,
      events: [],
      charges: [],
      completion_requirements: {
        minimum_photos: 0,
        require_signature: true,
        require_recipient_document: required,
        checklist: [],
      },
    };
    await page.route("**/api/appointments/?**", (route) =>
      route.fulfill({ json: [job] }),
    );
    await page.route(`**/api/appointments/${job.id}/attachments/`, (route) =>
      route.fulfill({ json: [] }),
    );
    await page.reload();
    await page
      .getByRole("button", {
        name: "Abrir atendimento #QAdocument: Cliente QA",
        exact: true,
      })
      .click();
    await page
      .getByRole("button", { name: "Concluir atendimento", exact: true })
      .click();
    const document = page.getByRole("textbox", {
      name: /^Documento do recebedor/,
    });
    if (required) await expect(document).toHaveAttribute("required", "");
    else await expect(document).not.toHaveAttribute("required", "");
    await expect(
      page.getByText(required ? "Obrigatório" : "Opcional", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Fechar painel", exact: true })
      .click();
    await page.unroute("**/api/appointments/?**");
    await page.unroute(`**/api/appointments/${job.id}/attachments/`);
  }
});
