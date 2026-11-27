import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

test.use({ baseURL: "http://127.0.0.1:8021" });

test("web appointment exposes a rejected mobile operation and pending photos", async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.goto("/?date=2033-12-12");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
  const headers = {
    "X-CSRFToken": (await (await page.request.get("/api/session/")).json())
      .csrf,
  };
  const clients = await (await page.request.get("/api/clients/")).json();
  const service = (
    await (await page.request.get("/api/services/")).json()
  ).find((r: any) => r.name === "Serviço Android QA");
  const auth = await (
    await page.request.post("/api/mobile/login/", {
      data: {
        username: "mobileqafleet",
        password: "QA-only-fleet-934873!",
        api_key: "android-qa-key-only-not-for-production-123456789",
      },
    })
  ).json();
  const mobile = {
    Authorization: `Bearer ${auth.token}`,
    "X-Offline-Protocol": "3",
  };
  const stale=await(await page.request.get('/api/appointments/?start=2033-12-12&end=2033-12-13')).json();
  for(const row of stale.filter((a:any)=>a.description==='QA diagnóstico de sincronização'&&a.technician===auth.user.id)){
    expect((await page.request.post(`/api/appointments/${row.id}/permanent-delete/`,{headers,data:{version:row.version}})).status()).toBe(204);
  }
  const response = await page.request.post("/api/appointments/", {
    headers,
    data: {
      client: clients.find((r: any) => r.code === "QA-ANDROID").id,
      service: service.id,
      technician: auth.user.id,
      starts_at: "2033-12-12T11:00:00-03:00",
      ends_at: "2033-12-12T12:00:00-03:00",
      description: "QA diagnóstico de sincronização",
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  const job = await response.json();
  try {
    const detail = await (
      await page.request.get(`/api/appointments/${job.id}/`, {
        headers: mobile,
      })
    ).json();
    const operation = {
      id: randomUUID(),
      appointment: job.id,
      ticket: detail.offline_ticket,
      previous_id: null,
      occurred_at: new Date().toISOString(),
      kind: "transition",
      payload: { status: "paused" },
    };
    const rejected = await page.request.post("/api/mobile/offline-replay/", {
      headers: mobile,
      data: operation,
    });
    expect(rejected.status()).toBe(400);
    const pending = await page.request.post("/api/mobile/offline-replay/", {
      headers: mobile,
      data: {
        ...operation,
        id: randomUUID(),
        kind: "photo",
        payload: {
          source: "camera",
          category: "before",
          description: "Foto de QA pendente",
          size: 100,
          sha256: "a".repeat(64),
        },
      },
    });
    expect(pending.status()).toBe(200);
    for (const theme of ["light", "dark"]) {
      await page.evaluate(
        (t) => localStorage.setItem("agenda-theme", t),
        theme,
      );
      await page.reload();
      const compact = page.locator(".appointment").filter({has:page.locator(".sync-indicator")});
      await expect(compact).toHaveCount(1);
      await expect(compact.getByRole("img", {name:/pendência.*sincronização/})).toBeVisible();
      const expand = page.getByRole("button", {name:"Expandir cards da agenda", exact:true});
      if (await expand.isVisible()) await expand.click();
      const card = page
        .locator(".appointment")
        .filter({ hasText: "sincronização pendente" });
      await expect(card).toHaveCount(1);
      await expect(card.getByRole("img", { name: /pendência.*sincronização/ })).toBeVisible();
      await expect(card).toContainText("1 anexo(s) pendente(s)");
      await card.locator(".event-open").click();
      const dialog = page.getByRole("dialog");
      const issues = dialog.getByRole("region", {
        name: "Pendências de sincronização",
        exact: true,
      });
      await expect(issues).toContainText("Técnico Frota QA");
      await expect(issues).toContainText("Última tentativa");
      await expect(issues).toContainText("Estado no servidor: Agendado");
      await expect(issues).not.toContainText("ErrorDetail");
      await expect(dialog).toContainText(
        "1 foto(s) aguardando envio do celular",
      );
      await page.screenshot({
        path: `../.runtime/qa/sync-diagnostics-${theme}.png`,
        fullPage: true,
      });
      await dialog
        .getByRole("button", { name: "Anexos (0)", exact: true })
        .click();
      await expect(dialog).toContainText(
        "As ordens de serviço do cliente e interna por e-mail aguardam todas as fotos",
      );
    }
    const full = await (await page.request.get(`/api/appointments/${job.id}/`)).json();
    const monitor = await page.context().newPage();
    try {
      await monitor.route('**/api/bootstrap/',async route=>{const response=await route.fetch();const data=await response.json();data.directory=data.directory.filter((t:any)=>t.id===auth.user.id).slice(0,1);await route.fulfill({json:data});});
      const today = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
      await monitor.route("**/api/appointments/?*", route => route.fulfill({ json: [{
        ...full, starts_at: `${today}T11:00:00-03:00`, ends_at: `${today}T12:00:00-03:00`,
      }] }));
      await monitor.goto("/monitor");
      if (await monitor.locator(".monitor-login").isVisible()) {
        await monitor.getByLabel("Usuário", {exact:true}).fill("androidqaadmin");
        await monitor.getByLabel("Senha", {exact:true}).fill("QA-only-admin-439482!");
        await monitor.getByRole("button", {name:"Entrar", exact:true}).click();
      }
      const warning = monitor.locator(".monitor-card.has-sync-issue");
      await expect(warning).toHaveCount(1);
      await expect(warning.getByRole("img", {name:/pendência.*sincronização/})).toBeVisible();
      expect(await warning.evaluate(node => getComputedStyle(node, "::after").animationName)).toBe("sync-border-turn");
      await monitor.screenshot({path:"../.runtime/sync-reliability-1.10.5/monitor-warning.png", fullPage:true});
      await monitor.emulateMedia({reducedMotion:"reduce"});
      expect(await warning.evaluate(node => getComputedStyle(node, "::after").animationName)).toBe("none");
      await monitor.unroute("**/api/appointments/?*");
      await monitor.route("**/api/appointments/?*", route => route.fulfill({json:[{
        ...full, sync_issues:[], starts_at:`${today}T11:00:00-03:00`, ends_at:`${today}T12:00:00-03:00`,
      }]}));
      await monitor.reload();
      await expect(monitor.locator(".monitor-card")).toHaveCount(1);
      await expect(monitor.locator(".sync-indicator")).toHaveCount(0);
    } finally { await monitor.close(); }
  } finally {
    const current = await (
      await page.request.get(`/api/appointments/${job.id}/`)
    ).json();
    const erased = await page.request.post(
      `/api/appointments/${job.id}/permanent-delete/`,
      {
        headers,
        data: { version: current.version },
      },
    );
    expect(erased.status()).toBe(204);
  }
});
