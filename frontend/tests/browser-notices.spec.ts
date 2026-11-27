import { test, expect, type Page, type Route } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:8021" });
const note = (id: number, read = false) => ({ id, appointment_id: null, message: `Aviso QA ${id}`, created_at: "2026-10-16T12:00:00-03:00", read, kind: "scheduled", context: {} });

async function prepare(page: Page, auto = true) {
  await page.clock.install();
  await page.addInitScript(({ auto }) => {
    localStorage.setItem("agenda-alerts", "true");
    localStorage.setItem("agenda-auto", String(auto));
    const state = window as any;
    state.nativeNotices = [];
    state.nativePermission = "granted";
    state.nativeFailure = false;
    class FakeNotification {
      static get permission() { return state.nativePermission; }
      static async requestPermission() { return state.nativePermission; }
      onclick: (() => void) | null = null;
      onclose: (() => void) | null = null;
      closed = false;
      constructor(public title: string, public options: any) {
        if (state.nativeFailure) throw new TypeError("Native notification unavailable");
        state.nativeNotices.push(this);
      }
      close() { this.closed = true; this.onclose?.(); }
    }
    Object.defineProperty(window, "Notification", { configurable: true, value: FakeNotification });
  }, { auto });
}

async function login(page: Page, username = "androidqaadmin", password = "QA-only-admin-439482!") {
  await page.getByLabel("Usuário", { exact: true }).fill(username);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".day-board")).toBeVisible();
}

async function logout(page: Page) {
  const open = page.getByRole("button", { name: "Abrir menu", exact: true });
  if (await open.count()) await open.click();
  await page.getByTitle("Sair da conta", { exact: true }).click();
  await expect(page.getByRole("button", { name: "Entrar", exact: true })).toBeVisible();
}

const nativeTitles = (page: Page) => page.evaluate(() => (window as any).nativeNotices.map((n: any) => n.title));
const refresh = (page: Page) => page.getByRole("button", { name: "Atualizar agenda", exact: true }).click();
async function history(page: Page, id: number) {
  const bell = page.getByRole("button", { name: "Notificações", exact: true });
  if (await bell.getAttribute("aria-expanded") !== "true") await bell.click();
  await expect(page.locator(".notification-popover.expanded")).toContainText(`Aviso QA ${id}`);
}

test("history stays in the bell; login, relogin and reload never replay old browser alerts", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await prepare(page);
  let rows = [note(10), note(9)], markedRead = 0;
  await page.route("**/api/notifications/", route => {
    if (route.request().method() === "POST") markedRead++;
    return route.fulfill({ json: rows });
  });
  await page.goto("/?date=2039-06-14");
  await login(page); await history(page, 10);
  expect(await nativeTitles(page)).toEqual([]);
  expect(markedRead).toBe(0);
  rows = [note(11), ...rows]; await refresh(page);
  await expect.poll(() => nativeTitles(page)).toEqual(["Aviso QA 11"]);
  await refresh(page); await history(page, 11);
  expect(await nativeTitles(page)).toEqual(["Aviso QA 11"]);
  await logout(page);
  expect(await page.evaluate(() => (window as any).nativeNotices.every((n: any) => n.closed))).toBe(true);
  rows = [note(15), note(14), note(13), ...rows];
  await page.clock.fastForward(14000);
  await login(page); await history(page, 15);
  expect(await nativeTitles(page)).toEqual(["Aviso QA 11"]);
  rows = [note(16), ...rows]; await refresh(page);
  await expect.poll(() => nativeTitles(page)).toEqual(["Aviso QA 11", "Aviso QA 16"]);
  await page.reload(); await history(page, 16);
  expect(await nativeTitles(page)).toEqual([]);
  rows = [note(17), ...rows]; await refresh(page);
  await expect.poll(() => nativeTitles(page)).toEqual(["Aviso QA 17"]);
  rows = [note(18, true), ...rows]; await refresh(page); await history(page, 18);
  expect(await nativeTitles(page)).toEqual(["Aviso QA 17"]);
  // A denied permission or native constructor failure never blocks the central.
  await page.evaluate(() => { (window as any).nativePermission = "denied"; });
  rows = [note(19), ...rows]; await refresh(page); await history(page, 19);
  await page.evaluate(() => { (window as any).nativePermission = "granted"; (window as any).nativeFailure = true; });
  rows = [note(20), ...rows]; await refresh(page); await history(page, 20);
  await page.evaluate(() => { (window as any).nativeFailure = false; });
  rows = [note(21), ...rows]; await refresh(page);
  await expect.poll(() => nativeTitles(page)).toEqual(["Aviso QA 17", "Aviso QA 21"]);
  expect(markedRead).toBe(0);
  expect(errors).toEqual([]);
});

test("new notices still arrive with calendar auto-refresh off; enabling alerts does not replay muted events", async ({ page }) => {
  await prepare(page, false);
  let rows = [note(30)];
  await page.route("**/api/notifications/", route => route.fulfill({ json: rows }));
  await page.goto("/?date=2039-06-14"); await login(page); await history(page, 30);
  rows = [note(31), ...rows]; await page.clock.fastForward(7100);
  await expect.poll(() => nativeTitles(page)).toEqual(["Aviso QA 31"]);
  await page.getByRole("button", { name: "Notificações do navegador", exact: true }).click();
  rows = [note(32), ...rows]; await page.clock.fastForward(7100); await history(page, 32);
  expect(await nativeTitles(page)).toEqual(["Aviso QA 31"]);
  await page.getByRole("button", { name: "Notificações do navegador", exact: true }).click();
  await history(page, 32);
  rows = [note(33), ...rows]; await page.clock.fastForward(7100);
  await expect.poll(() => nativeTitles(page)).toEqual(["Aviso QA 31", "Aviso QA 33"]);
});

test("late responses from the previous account cannot show its notices after a new login", async ({ page }) => {
  await prepare(page);
  let rows = [note(50)], hold = false, pending: Route | undefined;
  await page.route("**/api/notifications/", route => {
    if (hold) { pending = route; hold = false; return; }
    return route.fulfill({ json: rows });
  });
  await page.goto("/?date=2039-06-14"); await login(page); await history(page, 50);
  rows = [note(51), ...rows]; await refresh(page);
  await expect.poll(() => nativeTitles(page)).toEqual(["Aviso QA 51"]);
  hold = true; await refresh(page);
  await expect.poll(() => !!pending).toBe(true);
  await logout(page);
  rows = [note(25)];
  await login(page, "mobileqa", "QA-only-test-934873!"); await history(page, 25);
  await pending!.fulfill({ json: [note(52), note(51), note(50)] });
  await page.evaluate(() => (window as any).nativeNotices[0].onclick?.());
  await expect(page.locator(".notification-popover.expanded")).not.toContainText("Aviso QA 52");
  expect(await nativeTitles(page)).toEqual(["Aviso QA 51"]);
  rows = [note(26), ...rows]; await refresh(page);
  await expect.poll(() => nativeTitles(page)).toEqual(["Aviso QA 51", "Aviso QA 26"]);
});
