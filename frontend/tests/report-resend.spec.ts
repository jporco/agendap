import { test, expect } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:8021" });

test("manual resend selects a report and recipients, confirms, and prepares WhatsApp PDF", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const jobs = await (
    await page.request.get("/api/appointments/?start=2026-10-10&end=2026-10-12")
  ).json();
  const job = jobs.find(
    (row: any) => row.status === "completed" && row.technician,
  );
  expect(job).toBeTruthy();
  await page.getByLabel("Ir para data").fill(job.starts_at.slice(0, 10));
  await page
    .getByRole("button", {
      name: `Abrir atendimento #${job.identifier || job.id}: ${job.client_name}`,
      exact: true,
    })
    .click();
  const panel = page.getByRole("dialog");
  await expect(
    panel.getByText("Preparar envio por e-mail", { exact: true }),
  ).toHaveCount(0);
  const path = `**/api/appointments/${job.id}/resend-report/`;
  let posts = 0;
  const targets = [
    { kind: "client", recipient: "client@example.invalid" },
    { kind: "internal", recipient: "manager@example.invalid" },
    { kind: "internal", recipient: "cash@example.invalid" },
  ];
  await page.route(path, async (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({
        json: {
          version: job.version,
          targets,
          pending_attachments: 0,
          whatsapp: true,
        },
      });
    posts++;
    const payload = route.request().postDataJSON();
    expect(payload.confirm).toBe(true);
    expect(payload.request_id).toMatch(/^[a-f0-9-]{36}$/);
    if (payload.channel === "whatsapp")
      return route.fulfill({
        contentType: "application/pdf",
        body: "%PDF-QA-client-only",
      });
    expect(payload.targets).toEqual([targets[1]]);
    return route.fulfill({
      json: {
        smtp_configured: true,
        deliveries: [{ ...targets[1], status: "pending" }],
      },
    });
  });
  await expect(
    panel.getByRole("button", {
      name: "Reenviar O.S. do cliente",
      exact: true,
    }),
  ).toHaveClass(/client-os/);
  await expect(
    panel.getByRole("link", { name: "O.S. do cliente", exact: true }),
  ).toHaveClass(/client-os/);
  await panel
    .getByRole("button", { name: "Reenviar O.S. interna", exact: true })
    .click();
  await expect(panel.getByLabel("Forma de reenvio")).toHaveCount(0);
  await expect(
    panel.getByText("client@example.invalid", { exact: true }),
  ).toHaveCount(0);
  await panel
    .getByRole("checkbox", { name: "cash@example.invalid", exact: true })
    .uncheck();
  expect(posts).toBe(0);
  await panel.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(
    panel.getByText(
      "Deseja realmente reenviar a O.S. interna deste atendimento?",
      { exact: true },
    ),
  ).toBeVisible();
  expect(posts).toBe(0);
  await page.screenshot({
    path: "../.runtime/qa/report-resend-confirm.png",
    fullPage: true,
  });
  await panel
    .getByRole("button", { name: "Confirmar reenvio", exact: true })
    .click();
  await expect(panel).toContainText(
    "Ordem de Serviço interna → manager@example.invalid · Reenvio solicitado",
  );
  expect(posts).toBe(1);
  await panel
    .getByRole("button", { name: "Reenviar O.S. do cliente", exact: true })
    .click();
  await expect(
    panel.getByText("manager@example.invalid", { exact: true }),
  ).toHaveCount(0);
  await expect(
    panel.getByLabel("Forma de reenvio").locator('option[value="internal"]'),
  ).toHaveCount(0);
  await panel.getByLabel("Forma de reenvio").selectOption("whatsapp");
  await panel.getByRole("button", { name: "Continuar", exact: true }).click();
  await panel
    .getByRole("button", { name: "Confirmar reenvio", exact: true })
    .click();
  await expect(
    panel.getByRole("link", {
      name: "Baixar PDF para anexar no WhatsApp",
      exact: true,
    }),
  ).toBeVisible();
  await expect(panel).toContainText("o sistema não envia automaticamente");
  expect(posts).toBe(2);
  await panel
    .getByRole("button", { name: "Fechar painel", exact: true })
    .click();
  await page.route("**/api/bootstrap/", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.user.capabilities.resend_reports = false;
    await route.fulfill({ json: data });
  });
  await page.reload();
  await page.getByLabel("Ir para data").fill(job.starts_at.slice(0, 10));
  await page
    .getByRole("button", {
      name: `Abrir atendimento #${job.identifier || job.id}: ${job.client_name}`,
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("dialog").getByRole("button", { name: /Reenviar O.S./ }),
  ).toHaveCount(0);
});

test("client email stays separate; internal permission, pending photos and missing recipients are respected", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const jobs = await (
    await page.request.get("/api/appointments/?start=2026-10-10&end=2026-10-12")
  ).json();
  const job = jobs.find(
    (row: any) => row.status === "completed" && row.technician,
  );
  await page.getByLabel("Ir para data").fill(job.starts_at.slice(0, 10));
  const open = () =>
    page
      .getByRole("button", {
        name: `Abrir atendimento #${job.identifier || job.id}: ${job.client_name}`,
        exact: true,
      })
      .click();
  await open();
  const panel = page.getByRole("dialog");
  let pending = 0,
    empty = false,
    posts = 0;
  const client = { kind: "client", recipient: "client@example.invalid" };
  await page.route(
    `**/api/appointments/${job.id}/resend-report/`,
    async (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({
          json: {
            version: job.version,
            targets: empty
              ? []
              : [
                  client,
                  { kind: "internal", recipient: "private@example.invalid" },
                ],
            pending_attachments: pending,
            whatsapp: true,
          },
        });
      const payload = route.request().postDataJSON();
      expect(payload.channel).toBe("email");
      expect(payload.targets).toEqual([client]);
      expect(payload.confirm).toBe(true);
      posts++;
      return route.fulfill({
        json: {
          smtp_configured: true,
          deliveries: [{ ...client, status: "pending" }],
        },
      });
    },
  );
  await panel
    .getByRole("button", { name: "Reenviar O.S. do cliente", exact: true })
    .click();
  await expect(panel.getByLabel("Forma de reenvio")).toHaveValue("client");
  await expect(panel).not.toContainText("private@example.invalid");
  await panel.getByRole("button", { name: "Continuar", exact: true }).click();
  expect(posts).toBe(0);
  await panel
    .getByRole("button", { name: "Confirmar reenvio", exact: true })
    .click();
  await expect(panel).toContainText("Reenvio solicitado");
  expect(posts).toBe(1);
  pending = 2;
  await panel
    .getByRole("button", { name: "Reenviar O.S. do cliente", exact: true })
    .click();
  await expect(
    panel.getByRole("button", { name: "Continuar", exact: true }),
  ).toBeDisabled();
  await expect(panel).toContainText("2 foto(s) pendente(s)");
  await panel.getByRole("button", { name: "Cancelar", exact: true }).click();
  pending = 0;
  empty = true;
  await panel
    .getByRole("button", { name: "Reenviar O.S. interna", exact: true })
    .click();
  await expect(panel).toContainText("Nenhum destinatário interno configurado");
  await expect(
    panel.getByRole("button", { name: "Continuar", exact: true }),
  ).toBeDisabled();
  await panel.getByRole("button", { name: "Cancelar", exact: true }).click();
  await panel
    .getByRole("button", { name: "Fechar painel", exact: true })
    .click();
  await page.route("**/api/bootstrap/", async (route) => {
    const r = await route.fetch();
    const data = await r.json();
    data.user.capabilities.view_reports = false;
    data.user.capabilities.resend_reports = true;
    await route.fulfill({ json: data });
  });
  await page.reload();
  await page.getByLabel("Ir para data").fill(job.starts_at.slice(0, 10));
  await open();
  await expect(
    panel.getByRole("button", { name: "Reenviar O.S. interna", exact: true }),
  ).toHaveCount(0);
  await expect(
    panel.getByRole("link", { name: "O.S. interna", exact: true }),
  ).toHaveCount(0);
  await expect(
    panel.getByRole("button", {
      name: "Reenviar O.S. do cliente",
      exact: true,
    }),
  ).toBeVisible();
});
