import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

test.use({ baseURL: "http://127.0.0.1:8021" });
test("administrator reviews a cancelled phone operation and records an explicit archive decision", async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.goto("/?date=2029-12-11");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  await page.getByRole("button", { name: "Expandir cards da agenda" }).click();
  const headers = {
    "X-CSRFToken": (await (await page.request.get("/api/session/")).json())
      .csrf,
  };
  const clients = await (await page.request.get("/api/clients/")).json();
  const services = await (await page.request.get("/api/services/")).json();
  const auth = await (
    await page.request.post("/api/mobile/login/", {
      data: {
        username: "mobileqa",
        password: "QA-only-test-934873!",
        api_key: "android-qa-key-only-not-for-production-123456789",
      },
    })
  ).json();
  const mobile = {
    Authorization: `Bearer ${auth.token}`,
    "X-Offline-Protocol": "4",
  };
  const created = await page.request.post("/api/appointments/", {
    headers,
    data: {
      client: clients.find((r: any) => r.code === "QA-ANDROID").id,
      technician: auth.user.id,
      service: services.find((r: any) => r.name === "Serviço Android QA").id,
      starts_at: "2029-12-11T10:00:00-03:00",
      ends_at: "2029-12-11T11:00:00-03:00",
      description: "QA resolução de conflito administrativo",
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const job = await created.json();
  try {
    const local = await (
      await page.request.get(`/api/appointments/${job.id}/`, {
        headers: mobile,
      })
    ).json();
    expect(
      (
        await page.request.delete(`/api/appointments/${job.id}/`, {
          headers,
          data: {
            version: local.version,
            reason: "Cancelado enquanto o celular estava offline",
          },
        })
      ).status(),
    ).toBe(204);
    const op = {
      id: randomUUID(),
      appointment: job.id,
      ticket: local.offline_ticket,
      kind: "transition",
      previous_id: null,
      occurred_at: new Date().toISOString(),
      payload: { status: "traveling" },
    };
    expect(
      (
        await page.request.post("/api/mobile/offline-replay/", {
          headers: mobile,
          data: op,
        })
      ).status(),
    ).toBe(409);
    await page.reload();
    await page
      .getByRole("button", { name: "Expandir cards da agenda" })
      .click();
    await page
      .getByRole("button", { name: "Pesquisar e filtrar", exact: true })
      .click();
    await page.getByLabel("Filtrar status").selectOption("cancelled");
    const card = page
      .locator(".appointment")
      .filter({ hasText: job.identifier });
    await expect(card).toBeVisible();
    await card.locator(".event-open").click();
    const dialog = page.getByRole("dialog");
    const issues = dialog.getByRole("region", {
      name: "Pendências de sincronização",
      exact: true,
    });
    await expect(issues).toContainText("Em deslocamento");
    await issues
      .getByRole("button", { name: "Analisar e resolver", exact: true })
      .click();
    await expect(issues).toContainText("O servidor cancelou este atendimento");
    await expect(issues.getByLabel("Como resolver esta pendência")).toHaveValue(
      "archive",
    );
    await issues
      .getByLabel("Motivo da decisão administrativa")
      .fill("Manter o cancelamento e preservar os dados locais");
    await issues
      .getByRole("button", { name: "Revisar decisão", exact: true })
      .click();
    await expect(issues).toContainText(
      "Os originais permanecerão criptografados",
    );
    let detail = await (
      await page.request.get(`/api/appointments/${job.id}/`)
    ).json();
    expect(detail.sync_issues[0].resolution).toEqual({});
    await issues
      .getByRole("button", { name: "Confirmar decisão", exact: true })
      .click();
    await expect(issues).toContainText(
      "Decisão registrada: aguardando o celular aplicar o arquivamento",
    );
    await page.screenshot({
      path: "../.runtime/qa/sync-resolution-web.png",
      fullPage: true,
    });
    detail = await (
      await page.request.get(`/api/appointments/${job.id}/`)
    ).json();
    const directive = (
      await (
        await page.request.post("/api/mobile/changes/", {
          headers: mobile,
          data: { known: {} },
        })
      ).json()
    ).sync_resolutions.find((r: any) => r.operation === op.id);
    expect(
      (
        await page.request.post("/api/mobile/sync-resolution-ack/", {
          headers: mobile,
          data: { id: directive.id, operation: op.id, archived: true },
        })
      ).status(),
    ).toBe(200);
    await dialog
      .getByRole("button", { name: "Fechar painel", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Atualizar agenda", exact: true })
      .click();
    await card.locator(".event-open").click();
    await expect(
      dialog.getByRole("region", {
        name: "Pendências de sincronização",
        exact: true,
      }),
    ).toHaveCount(0);
    expect(
      (await (await page.request.get(`/api/appointments/${job.id}/`)).json())
        .status,
    ).toBe("cancelled");
  } finally {
    const current = await (
      await page.request.get(`/api/appointments/${job.id}/`)
    ).json();
    expect(
      (
        await page.request.post(
          `/api/appointments/${job.id}/permanent-delete/`,
          {
            headers,
            data: { version: current.version },
          },
        )
      ).status(),
    ).toBe(204);
  }
});
