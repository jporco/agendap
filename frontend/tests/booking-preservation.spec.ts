import { test, expect } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });

test("cancelar arquivo preserva o formulário; saída não explícita minimiza e X descarta", async ({
  page,
}) => {
  await page.route("**/api/dispatch-notices/", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route("**/api/team-messages/alerts/", (route) =>
    route.fulfill({ json: { results: [], has_more: false } }),
  );
  await page.goto("/?date=2030-05-20");
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.getByRole("button", { name: "Agendar", exact: true }).click();
  const panel = page.getByRole("dialog", {
    name: "Novo atendimento",
    exact: true,
  });
  const description = panel.getByLabel("O que deve ser feito");
  await description.fill("Preservar a descrição e a seleção do agendamento.");
  await panel
    .locator('input[type="file"]')
    .dispatchEvent("cancel", { bubbles: true });
  await expect(panel).toBeVisible();
  await expect(description).toHaveValue(
    "Preservar a descrição e a seleção do agendamento.",
  );
  for (const action of ["escape", "native-close"]) {
    if (action === "escape") await page.keyboard.press("Escape");
    else await panel.evaluate((node: HTMLDialogElement) => node.close());
    await expect(panel).not.toBeVisible();
    const dock = page.locator(".minimized-form");
    await expect(dock).toBeVisible();
    await dock.getByRole("button", { name: /Restaurar/ }).click();
    await expect(panel).toBeVisible();
    await expect(description).toHaveValue(
      "Preservar a descrição e a seleção do agendamento.",
    );
  }
  await panel
    .getByRole("button", { name: "Fechar painel", exact: true })
    .click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator(".minimized-form")).toHaveCount(0);
  await page.getByRole("button", { name: "Agendar", exact: true }).click();
  await expect(panel.getByLabel("O que deve ser feito")).toHaveValue("");
});
