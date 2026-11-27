import { test, expect } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:8021" });

for (const theme of ["light", "dark"]) {
  test(`client on-call day flags and optional observation persist in ${theme}`, async ({
    page,
  }) => {
    await page.goto("/");
    await page.evaluate(
      (value) => localStorage.setItem("agenda-theme", value),
      theme,
    );
    await page.reload();
    await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
    await page
      .getByLabel("Senha", { exact: true })
      .fill("QA-only-admin-439482!");
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page.getByRole("button", { name: "Agendar", exact: true })).toBeVisible();
    const headers = {
      "X-CSRFToken": (await (await page.request.get("/api/session/")).json())
        .csrf,
    };
    const clients = await (await page.request.get("/api/clients/")).json();
    const original = clients.find(
      (client: any) => client.code === "QA-ANDROID",
    );
    const path = `/api/clients/${original.id}/`;
    const update = async (data: any) => {
      const current = await (await page.request.get(path)).json();
      const response = await page.request.patch(path, {
        headers,
        data: { version: current.version, ...data },
      });
      expect(response.ok()).toBeTruthy();
      return response.json();
    };
    try {
      // The legacy weekend on-call entry must become a day flag, not normal opening.
      await update({
        business_hours_enabled: true,
        business_on_call_days: [],
        business_hours_note: "",
        business_hours: {
          "0": [{ open: "08:00", close: "12:00", on_call: false }],
          "5": [],
        },
      });
      await page.reload();
      await expect(page.getByRole("button", { name: "Agendar", exact: true })).toBeVisible();
      const menu = page.getByRole("button", {
        name: "Abrir menu",
        exact: true,
      });
      if (await menu.count()) await menu.click();
      await page
        .getByRole("button", { name: "Clientes e contratos", exact: true })
        .click();
      await page
        .getByRole("button", {
          name: `Abrir ${original.data.name}`,
          exact: true,
        })
        .click();
      const panel = page.locator("dialog[open]");
      const editor = panel.locator(".client-hours-editor");
      await expect(
        editor.getByRole("textbox", {
          name: "Observação dos horários e plantão",
          exact: true,
        }),
      ).toBeHidden();
      await expect(
        editor.getByRole("checkbox", { name: /^Plantão disponível em / }),
      ).toHaveCount(7);
      await expect(
        editor.getByRole("textbox", {
          name: "Horário 1 período 1 abre",
          exact: true,
        }),
      ).toHaveValue("08:00");
      await editor
        .getByRole("checkbox", {
          name: "Plantão disponível em Segunda",
          exact: true,
        })
        .check();
      await editor
        .getByRole("checkbox", {
          name: "Plantão disponível em Sábado",
          exact: true,
        })
        .check();
      await editor
        .getByRole("button", { name: "Adicionar observação", exact: true })
        .click();
      const note = "Plantão somente de madrugada\nLigar antes. <teste>";
      await editor
        .getByRole("textbox", {
          name: "Observação dos horários e plantão",
          exact: true,
        })
        .fill(note);
      await editor
        .getByRole("button", { name: "Ocultar observação", exact: true })
        .click();
      await panel.getByRole("button", { name: "Salvar", exact: true }).click();
      await expect(panel).toHaveCount(0);
      const saved = await (await page.request.get(path)).json();
      expect(saved.business_on_call_days).toEqual([0, 5]);
      expect(saved.business_hours_note).toBe(note);
      expect(saved.business_hours["0"][0].open).toBe("08:00");
      expect(saved.business_hours["5"] || []).toEqual([]);
      const row = page
        .locator("tr")
        .filter({
          has: page.getByRole("button", {
            name: `Abrir ${original.data.name}`,
            exact: true,
          }),
        });
      await row.locator(".business-hours-trigger").click();
      const popup = page.getByRole("dialog", {
        name: "Horários de funcionamento",
        exact: true,
      });
      await expect(
        popup.getByText("Fechado — Plantão disponível", { exact: true }),
      ).toBeVisible();
      await expect(
        popup.getByText("08:00 – 12:00 — Plantão disponível", { exact: true }),
      ).toBeVisible();
      await expect(popup.locator(".business-hours-note")).toHaveText(note);
      expect(
        await popup
          .locator(".business-hours-note")
          .evaluate((node) => node.previousElementSibling?.tagName),
      ).toBe("TABLE");
      await page.screenshot({
        path: test.info().outputPath(`on-call-${theme}.png`),
      });
      await page.keyboard.press("Escape");
      await page
        .getByRole("button", {
          name: `Abrir ${original.data.name}`,
          exact: true,
        })
        .click();
      await expect(
        panel.getByRole("textbox", {
          name: "Observação dos horários e plantão",
          exact: true,
        }),
      ).toHaveValue(note);
      await panel
        .getByRole("checkbox", {
          name: "Plantão disponível em Sábado",
          exact: true,
        })
        .uncheck();
      await panel
        .getByRole("textbox", {
          name: "Observação dos horários e plantão",
          exact: true,
        })
        .fill("");
      await panel.getByRole("button", { name: "Salvar", exact: true }).click();
      await expect(panel).toHaveCount(0);
      await page.setViewportSize({ width: 390, height: 720 });
      await row.locator(".business-hours-trigger").click();
      await expect(popup.locator(".business-hours-note")).toHaveCount(0);
      const box = await popup.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(390);
      await expect(
        popup.getByText("Fechado — Plantão disponível", { exact: true }),
      ).toHaveCount(0);
    } finally {
      test.setTimeout(test.info().timeout + 10000);
      await update({
        business_hours_enabled: original.business_hours_enabled,
        business_hours: original.business_hours,
        business_on_call_days: original.business_on_call_days,
        business_hours_note: original.business_hours_note,
      });
    }
  });
}
