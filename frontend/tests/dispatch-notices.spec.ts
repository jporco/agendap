import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:8021" });

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Agendar", exact: true }),
  ).toBeVisible();
  const session = await (await page.request.get("/api/session/")).json();
  const user = await (
    await page.request.get(`/api/users/${session.user.id}/`)
  ).json();
  const headers = { "X-CSRFToken": session.csrf };
  return { user, headers };
}
async function technician(page: Page) {
  const login = await page.request.post("/api/mobile/login/", {
    data: {
      username: "mobileqa",
      password: "QA-only-test-934873!",
      api_key: "android-qa-key-only-not-for-production-123456789",
    },
  });
  expect(login.status()).toBe(200);
  const session = await login.json();
  const headers = { Authorization: `Bearer ${session.token}` };
  const rows = await (
    await page.request.get("/api/appointments/", { headers })
  ).json();
  const existing = rows.find((row: any) => row.technician === session.user.id);
  expect(existing).toBeTruthy();
  const job = await (
    await page.request.get(`/api/appointments/${existing.id}/`, { headers })
  ).json();
  return { headers, job, user: session.user };
}
async function createNotice(
  page: Page,
  mobile: Awaited<ReturnType<typeof technician>>,
  message: string,
) {
  const response = await page.request.post("/api/mobile/dispatch-notices/", {
    headers: mobile.headers,
    data: {
      id: randomUUID(),
      appointment: mobile.job.id,
      ticket: mobile.job.offline_ticket,
      message,
      created_at: new Date().toISOString(),
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}
async function expandNotices(page: Page) {
  const expand = page.getByRole("button", { name: /Ver todos os .* avisos/ });
  await expect(page.locator(".dispatch-notice").first()).toBeVisible();
  if (await expand.count()) await expand.click();
}

for (const theme of ["light", "dark"]) {
  test(`only opted-in users see notices and accept with actor attribution (${theme})`, async ({
    page,
  }, info) => {
    const { user, headers } = await enter(page);
    const mobile = await technician(page);
    const toggle = async (enabled: boolean) => {
      const response = await page.request.patch(`/api/users/${user.id}/`, {
        headers,
        data: {
          permission_overrides: {
            ...user.permission_overrides,
            receive_dispatch_notices: enabled,
          },
        },
      });
      expect(response.status(), await response.text()).toBe(200);
    };
    const message = `QA web aviso ${randomUUID()}`;
    try {
      await toggle(false);
      await page.evaluate(
        (value) => localStorage.setItem("agenda-theme", value),
        theme,
      );
      await page.reload();
      await expect(
        page.getByRole("button", { name: "Agendar", exact: true }),
      ).toBeVisible();
      const notice = await createNotice(page, mobile, message);
      expect((await page.request.get("/api/dispatch-notices/")).status()).toBe(
        403,
      );
      await expect(page.locator(".office-dispatch-notices")).toHaveCount(0);
      await toggle(true);
      await page.reload();
      await expandNotices(page);
      const card = page
        .locator(".office-dispatch-notices .dispatch-notice")
        .filter({ hasText: message });
      await expect(card).toBeVisible();
      await expect(card).toContainText(mobile.user.name);
      await expect(card).toContainText(mobile.job.client_name);
      await page.screenshot({ path: info.outputPath(`office-${theme}.png`) });
      await card.getByRole("button", { name: "Aceitar", exact: true }).click();
      await expect(card).toHaveCount(0);
      const own = await (
        await page.request.get("/api/mobile/dispatch-notices/", {
          headers: mobile.headers,
        })
      ).json();
      const reply = own.find((row: any) => row.id === notice.id);
      expect(reply.state).toBe("accepted");
      expect(reply.handled_by).toBe(user.name);
      expect(reply.handled_at).toBeTruthy();
    } finally {
      await page.request.patch(`/api/users/${user.id}/`, {
        headers,
        data: { permission_overrides: user.permission_overrides },
      });
    }
  });
}

test("monitor notice requests contact through its protected session and revocation hides pending data", async ({
  page,
}, info) => {
  test.setTimeout(60000);
  const { user, headers } = await enter(page);
  const mobile = await technician(page);
  const message = `QA monitor aviso ${randomUUID()}`;
  await page.route("**/api/bootstrap/", async route => {
    const response = await route.fetch(); const boot = await response.json();
    return route.fulfill({ response, json: { ...boot, directory: boot.directory.filter((row: any) => row.id === mobile.user.id) } });
  });
  // This scenario owns these notices; old QA records must not cover its controls.
  await page.route("**/api/dispatch-notices/", async route => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const rows = await response.json();
    return route.fulfill({ response, json: rows.filter((row: any) => row.message.startsWith(message)) });
  });
  const permission = {
    ...user.permission_overrides,
    receive_dispatch_notices: true,
  };
  try {
    expect(
      (
        await page.request.patch(`/api/users/${user.id}/`, {
          headers,
          data: { permission_overrides: permission },
        })
      ).status(),
    ).toBe(200);
    const notice = await createNotice(page, mobile, message);
    await page.goto("/monitor");
    await expandNotices(page);
    const card = page.locator(".dispatch-notice").filter({ hasText: message });
    await expect(card).toBeVisible();
    if (await page.locator(".monitor-dispatch").filter({ has: card }).count()) {
      expect(
        await card.evaluate(
          (element) => getComputedStyle(element).animationName,
        ),
      ).toContain("dispatch-pulse");
    }
    await page.screenshot({ path: info.outputPath("monitor-notice.png") });
    await card
      .getByRole("button", { name: "Entrar em contato", exact: true })
      .click();
    await expect(card).toHaveCount(0);
    const own = await (
      await page.request.get("/api/mobile/dispatch-notices/", {
        headers: mobile.headers,
      })
    ).json();
    expect(own.find((row: any) => row.id === notice.id).state).toBe("contact");
    const pending = await createNotice(page, mobile, message + " revogação");
    await expect(
      page.locator(".dispatch-notice").filter({ hasText: pending.message }),
    ).toBeVisible({ timeout: 15000 });
    const noPermission = {
      ...user.permission_overrides,
      receive_dispatch_notices: false,
    };
    expect(
      (
        await page.request.patch(`/api/users/${user.id}/`, {
          headers,
          data: { permission_overrides: noPermission },
        })
      ).status(),
    ).toBe(200);
    await expect(page.locator(".dispatch-notice")).toHaveCount(0, {
      timeout: 15000,
    });
    expect(
      (
        await page.request.get("/api/dispatch-notices/", {
          headers: { "X-Agenda-Monitor": "1" },
        })
      ).status(),
    ).toBe(403);
  } finally {
    await page.request.patch(`/api/users/${user.id}/`, {
      headers,
      data: { permission_overrides: user.permission_overrides },
    });
  }
});

test("appointment history shows confirmed device receipt without implying human reading", async ({
  page,
}) => {
  await enter(page);
  const mobile = await technician(page);
  const response = await page.request.post("/api/mobile/delivery-ack/", {
    headers: mobile.headers,
    data: {
      receipts: [
        {
          appointment: mobile.job.id,
          ticket: mobile.job.offline_ticket,
          received_at: new Date().toISOString(),
          initial_download: true,
        },
      ],
    },
  });
  expect(response.status()).toBe(200);
  const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await menu.count()) await menu.click();
  await page
    .getByRole("button", { name: "Ordens de Serviço", exact: true })
    .click();
  const stamp = mobile.job.starts_at.slice(0, 10);
  await page.getByLabel("De", { exact: true }).fill(stamp);
  await page.getByLabel("Até", { exact: true }).fill(stamp);
  await page
    .getByLabel("Pesquisar", { exact: true })
    .fill(mobile.job.identifier);
  await page
    .getByRole("button", {
      name: `#${mobile.job.identifier} · ${mobile.job.client_name}`,
      exact: true,
    })
    .click();
  const panel = page.locator("dialog[open]");
  await panel.getByRole("button", { name: "Histórico", exact: true }).click();
  await expect(panel).toContainText(
    /Recebido no aplicativo|Aviso de agendamento recebido|Recebimento confirmado/,
  );
  await expect(panel).toContainText("Recebimento não comprova leitura.");
});
