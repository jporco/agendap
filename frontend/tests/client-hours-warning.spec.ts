import { test, expect } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

let server: ViteDevServer, base: string;
test.beforeAll(async () => {
  server = await createServer({
    configFile: false,
    root: fileURLToPath(new URL("..", import.meta.url)),
    plugins: [react()],
    server: { host: "127.0.0.1", port: 0 },
  });
  await server.listen();
  const address = server.httpServer!.address();
  if (!address || typeof address === "string") throw new Error("Missing isolated server address");
  base = `http://127.0.0.1:${address.port}/tests/fixtures/client-hours.html`;
});
test.afterAll(async () => { await server?.close(); });

for (const theme of ["light", "dark"]) {
  test(`${theme}: confirm or cancel a client lunch warning without native dialog`, async ({ page }) => {
    let saves = 0, native = 0;
    page.on("dialog", async (dialog) => { native++; await dialog.dismiss(); });
    await page.route("**/api/**", async (route) => {
      if (route.request().url().endsWith("/api/appointments/") && route.request().method() === "POST") {
        saves++;
        return route.fulfill({ json: { id: 1000, technician: 1 } });
      }
      await route.fulfill({ json: [] });
    });
    await page.goto(`${base}?theme=${theme}`);
    const form = page.locator(".appointment-form");
    await form.getByRole("button", { name: "Agendar atendimento" }).click();
    await expect(page.getByRole("alert")).toContainText("Parte do atendimento");
    expect(saves).toBe(0);
    const cancel = page.getByRole("button", { name: "Cancelar", exact: true });
    await expect(cancel).toBeFocused();
    const confirm = page.getByRole("button", { name: "Confirmar agendamento" });
    const a = await cancel.boundingBox(), b = await confirm.boundingBox();
    expect(a!.y).toBe(b!.y);
    expect(a!.height).toBe(b!.height);
    await cancel.click();
    await expect(form).toBeVisible();
    await expect(form.locator("textarea").first()).toHaveValue("Verificação isolada de funcionamento");
    expect(saves).toBe(0);
    await form.getByRole("button", { name: "Agendar atendimento" }).click();
    await confirm.click();
    await expect(page.getByRole("status")).toHaveText("Agendamento de teste salvo");
    expect(saves).toBe(1);
    expect(native).toBe(0);
  });
}

for (const scenario of ["inside", "disabled", "edit", "unknown", "on-call"]) {
  test(`save flow: ${scenario}`, async ({ page }) => {
    let saves = 0;
    await page.route("**/api/**", async (route) => {
      if (/\/api\/appointments\/(?:999\/)?$/.test(route.request().url()) && ["POST", "PATCH"].includes(route.request().method())) {
        saves++;
        return route.fulfill({ json: { id: 1000, technician: 1 } });
      }
      await route.fulfill({ json: [] });
    });
    await page.goto(`${base}?scenario=${scenario}`);
    await page.locator(".appointment-form").getByRole("button", { name: scenario === "edit" ? "Salvar alterações" : "Agendar atendimento" }).click();
    if (scenario === "unknown" || scenario === "on-call") {
      await expect(page.getByRole("alert")).toContainText(scenario === "unknown" ? "Não foi possível verificar" : "Há plantão");
      expect(saves).toBe(0);
      await page.getByRole("button", { name: "Confirmar agendamento" }).click();
    }
    await expect(page.getByRole("status")).toHaveText("Agendamento de teste salvo");
    expect(saves).toBe(1);
  });
}
