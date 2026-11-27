import { test, expect } from "@playwright/test";
test.use({ baseURL: "http://127.0.0.1:8021" });
async function login(page: any, date = "2030-12-31") {
  await page.goto(`/?date=${date}`);
  await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
  await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByLabel("Ir para data", { exact: true })).toHaveValue(
    date,
  );
}
const blur = (page: any) =>
  page.evaluate(() => (document.activeElement as HTMLElement)?.blur());

test("arrows navigate days across year and month boundaries and up/down return to today", async ({
  page,
}) => {
  await login(page);
  const date = page.getByLabel("Ir para data", { exact: true });
  await blur(page);
  await page.keyboard.press("ArrowRight");
  await expect(date).toHaveValue("2031-01-01");
  await page.keyboard.press("ArrowLeft");
  await expect(date).toHaveValue("2030-12-31");
  await page.keyboard.press("ArrowLeft");
  await expect(date).toHaveValue("2030-12-30");
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  await page.keyboard.press("ArrowUp");
  await expect(date).toHaveValue(today);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await expect(date).toHaveValue(today);
  await page.getByRole("button", { name: "Semana", exact: true }).click();
  await blur(page);
  await page.keyboard.press("ArrowLeft");
  expect(await date.inputValue()).not.toBe(today);
  await expect(
    page.getByRole("button", { name: "Semana", exact: true }),
  ).toHaveClass(/active/);
});

test("shortcuts leave inputs, dialogs, notifications and minimized drafts safe", async ({
  page,
}) => {
  await login(page);
  const date = page.getByLabel("Ir para data", { exact: true });
  await page
    .getByRole("button", { name: "Pesquisar e filtrar", exact: true })
    .click();
  const text = page.getByPlaceholder("Buscar cliente, técnico ou atendimento…");
  await text.fill("rede");
  await text.press("ArrowRight");
  await expect(date).toHaveValue("2030-12-31");
  await text.fill("");
  // A date input and native selects must retain their normal keyboard behavior.
  await date.focus();
  await page.keyboard.press("ArrowUp");
  await date.fill("2030-12-31");
  const tech = page.getByLabel("Filtrar técnico", { exact: true });
  await tech.focus();
  await page.keyboard.press("ArrowDown");
  await expect(date).toHaveValue("2030-12-31");
  await blur(page);
  await page.keyboard.press("Control+ArrowRight");
  await expect(date).toHaveValue("2030-12-31");
  await page.getByRole("button", { name: "Agendar", exact: true }).click();
  const panel = page.getByRole("dialog");
  const task = panel.getByRole("textbox", {
    name: "O que deve ser feito",
    exact: true,
  });
  await task.fill("Rascunho seguro");
  await blur(page);
  await page.keyboard.press("ArrowRight");
  await expect(date).toHaveValue("2030-12-31");
  await panel
    .getByRole("button", { name: "Minimizar agendamento", exact: true })
    .click();
  await blur(page);
  await page.keyboard.press("ArrowRight");
  await expect(date).toHaveValue("2031-01-01");
  await page
    .getByRole("button", { name: "Restaurar agendamento", exact: true })
    .click();
  await expect(task).toHaveValue("Rascunho seguro");
  await panel.getByRole("button", { name: "Fechar", exact: true }).click();
  await page.getByRole("button", { name: "Notificações", exact: true }).click();
  await blur(page);
  await page.keyboard.press("ArrowLeft");
  await expect(date).toHaveValue("2031-01-01");
});

test("folga is a styled accessible tab under users and absent from clients", async ({
  page,
}) => {
  await login(page);
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .getByRole("button", { name: "Clientes e contratos", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Folgas / férias", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("tab", { name: "Folgas / férias", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Usuários e permissões", exact: true })
    .click();
  const users = page.getByRole("tab", {
    name: "Usuários e permissões",
    exact: true,
  });
  const folga = page.getByRole("tab", { name: "Folgas / férias", exact: true });
  await expect(users).toHaveAttribute("aria-selected", "true");
  await users.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Grupos", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Perfis de permissões", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(folga).toBeFocused();
  await expect(folga).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("tabpanel", { name: "Folgas / férias", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Novo usuário", exact: true }),
  ).toHaveCount(0);
  const border = await folga.evaluate(
    (el) => getComputedStyle(el).borderBottomWidth,
  );
  expect(parseFloat(border)).toBeGreaterThan(0);
  await expect(folga).toHaveCSS("border-bottom-style", "solid");
  await page.screenshot({
    path: "../.runtime/qa/users-absences-tabs-light.png",
  });
  await page
    .getByRole("button", { name: "Alternar tema", exact: true })
    .click();
  await page.screenshot({
    path: "../.runtime/qa/users-absences-tabs-dark.png",
  });
  await folga.focus();
  await page.keyboard.press("Home");
  await expect(users).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("button", { name: "Novo usuário", exact: true }),
  ).toBeVisible();
});
