import { expect, test } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:8021" });

test("monitor cookie survives ordinary edits but not password reset, and requires CSRF", async ({ page, playwright }) => {
  const admin = await playwright.request.newContext({ baseURL: "http://127.0.0.1:8021" });
  const session = await (await admin.get("/api/session/")).json();
  const login = await admin.post("/api/login/", {
    headers: { "X-CSRFToken": session.csrf },
    data: { username: "androidqaadmin", password: "QA-only-admin-439482!" },
  });
  expect(login.status()).toBe(200);
  const headers = { "X-CSRFToken": (await (await admin.get("/api/session/")).json()).csrf };
  const username = `monitor-safety-${Date.now()}`;
  const created = await admin.post("/api/users/", {
    headers,
    data: { username, first_name: "Monitor QA temporário", role: "technician", is_technician: true, password: "QA-monitor-only-48392!" },
  });
  expect(created.status()).toBe(201);
  const user = await created.json();
  async function enter(password: string) {
    await page.getByLabel("Usuário", { exact: true }).fill(username);
    await page.getByLabel("Senha", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page.locator(".monitor-top")).toBeVisible();
  }
  try {
    await page.goto("/monitor");
    await enter("QA-monitor-only-48392!");
    await page.context().clearCookies({ name: "sessionid" });
    await page.reload();
    await expect(page.locator(".monitor-top")).toBeVisible();
    const denied = await page.request.post("/api/monitor/stay/", { headers: { "X-Agenda-Monitor": "1" }, data: {} });
    expect(denied.status()).toBe(403);
    const monitorSession = await (await page.request.get("/api/session/", { headers: { "X-Agenda-Monitor": "1" } })).json();
    const accepted = await page.request.post("/api/monitor/stay/", { headers: { "X-Agenda-Monitor": "1", "X-CSRFToken": monitorSession.csrf }, data: {} });
    expect(accepted.status()).toBe(200);
    const renamed = await admin.patch(`/api/users/${user.id}/`, { headers, data: { first_name: "Monitor QA renomeado" } });
    expect(renamed.status()).toBe(200);
    await page.reload();
    await expect(page.locator(".monitor-top")).toBeVisible();
    const reset = await admin.patch(`/api/users/${user.id}/`, { headers, data: { password: "QA-monitor-new-73289!" } });
    expect(reset.status()).toBe(200);
    await page.reload();
    await expect(page.locator(".monitor-login")).toBeVisible();
    await enter("QA-monitor-new-73289!");
  } finally {
    expect((await admin.delete(`/api/users/${user.id}/`, { headers })).status()).toBe(204);
    await admin.dispose();
  }
});
