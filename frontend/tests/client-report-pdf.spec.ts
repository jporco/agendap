import { test, expect, type Route } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
test.use({ baseURL: "http://127.0.0.1:8021" });
test.describe.configure({ mode: "serial" });
for (const theme of ["light", "dark"])
  test(`PDF do cliente: mês, intervalo inclusivo e download real (${theme})`, async ({
    page,
  }) => {
    test.setTimeout(60000);
    await page.addInitScript(
      (theme) => localStorage.setItem("agenda-theme", theme),
      theme,
    );
    await page.goto("/");
    await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
    await page
      .getByLabel("Senha", { exact: true })
      .fill("QA-only-admin-439482!");
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Agendar", exact: true }),
    ).toBeVisible();
    const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
    if (await menu.isVisible()) await menu.click();
    const csrf = (await (await page.request.get("/api/session/")).json()).csrf,
      headers = { "X-CSRFToken": csrf };
    const source = (
      await (await page.request.get("/api/clients/")).json()
    ).find((c: any) => c.code === "QA-ANDROID");
    const service = (
      await (await page.request.get("/api/services/")).json()
    ).find((s: any) => s.name === "Serviço Android QA");
    let copy: any, user: any;
    const jobs: any[] = [];
    const stamp = Date.now(),
      name = `Cliente Relatório PDF QA ${stamp}`;
    try {
      let r = await page.request.post(`/api/clients/${source.id}/duplicate/`, {
        headers,
        data: { version: source.version, request_id: randomUUID() },
      });
      expect(r.status(), await r.text()).toBe(201);
      copy = await r.json();
      r = await page.request.patch(`/api/clients/${copy.id}/`, {
        headers,
        data: {
          version: copy.version,
          local_data: { ...copy.data, name, address: "Rua do Relatório, 123" },
        },
      });
      expect(r.status(), await r.text()).toBe(200);
      copy = await r.json();
      r = await page.request.post("/api/users/", {
        headers,
        data: {
          username: `pdfqa-${stamp}`,
          password: "QA-PDF-only-8473!",
          first_name: `Técnico PDF QA ${stamp}`,
          role: "technician",
          is_technician: true,
        },
      });
      expect(r.status(), await r.text()).toBe(201);
      user = await r.json();
      for (const day of ["10", "11"]) {
        r = await page.request.post("/api/appointments/", {
          headers,
          data: {
            technician: user.id,
            client: copy.id,
            service: service.id,
            starts_at: `2040-01-${day}T10:00:00-03:00`,
            ends_at: `2040-01-${day}T11:00:00-03:00`,
            description: `Solicitação PDF QA dia ${day}`,
            price: "90",
          },
        });
        expect(r.status(), await r.text()).toBe(201);
        jobs.push(await r.json());
      }
      await page
        .locator(".sidebar")
        .getByRole("button", { name: "Ordens de Serviço", exact: true })
        .click();
      await page
        .getByRole("button", { name: "PDF por cliente", exact: true })
        .click();
      const panel = page.getByRole("dialog", {
        name: "PDF das O.S. por cliente",
        exact: true,
      });
      await panel
        .getByRole("textbox", { name: "Cliente / unidade", exact: true })
        .fill(name);
      await panel
        .locator(".client-pdf-choices")
        .getByRole("button", { name: new RegExp(name) })
        .click();
      await panel.getByLabel("Mês", { exact: true }).fill("2040-01");
      await panel.screenshot({
        path: test.info().outputPath(`client-pdf-${theme}.png`),
      });
      let promised = page.waitForEvent("download");
      await panel
        .getByRole("button", { name: "Gerar e baixar PDF", exact: true })
        .click();
      let download = await promised;
      const first = test.info().outputPath("month.pdf");
      await download.saveAs(first);
      const text = execFileSync("pdftotext", [first, "-"]).toString();
      expect(text).toContain(jobs[0].identifier);
      expect(text).toContain(jobs[1].identifier);
      expect(text).toContain("Atendimento ainda não concluído");
      await panel
        .getByRole("combobox", { name: "Selecionar período", exact: true })
        .selectOption("range");
      await panel.getByLabel("De", { exact: true }).fill("2040-01-11");
      await panel
        .getByLabel("Até (inclusive)", { exact: true })
        .fill("2040-01-11");
      promised = page.waitForEvent("download");
      await panel
        .getByRole("button", { name: "Gerar e baixar PDF", exact: true })
        .click();
      download = await promised;
      const second = test.info().outputPath("day.pdf");
      await download.saveAs(second);
      const dayText = execFileSync("pdftotext", [second, "-"]).toString();
      expect(dayText).not.toContain(jobs[0].identifier);
      expect(dayText).toContain(jobs[1].identifier);
      await panel
        .getByRole("combobox", { name: "Situação das O.S.", exact: true })
        .selectOption("completed");
      await panel
        .getByRole("button", { name: "Gerar e baixar PDF", exact: true })
        .click();
      await expect(panel).toContainText("Nenhuma O.S. disponível");
      await page.setViewportSize({ width: 390, height: 844 });
      await panel.screenshot({
        path: test.info().outputPath(`client-pdf-mobile-${theme}.png`),
      });
      expect(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(
        true,
      );
      expect((await panel.boundingBox())!.width).toBeLessThanOrEqual(390);
      let pending: Route | null = null;
      await page.route(/\/api\/reports\/client-pdf\/\?/, (route) => {
        pending = route;
      });
      await panel
        .getByRole("button", { name: "Gerar e baixar PDF", exact: true })
        .click();
      await expect.poll(() => !!pending).toBe(true);
      await panel
        .getByRole("button", { name: "Cancelar geração", exact: true })
        .click();
      await expect(panel).toHaveCount(0);
      await (pending as unknown as Route).abort().catch(() => {});
    } finally {
      for (const job of jobs) {
        const latest = await (
          await page.request.get(`/api/appointments/${job.id}/`)
        ).json();
        expect(
          (
            await page.request.post(
              `/api/appointments/${job.id}/permanent-delete/`,
              {
                headers,
                data: {
                  version: latest.version,
                  reason: "Limpeza de fixture PDF QA",
                },
              },
            )
          ).status(),
        ).toBe(204);
      }
      if (user)
        expect(
          (
            await page.request.delete(`/api/users/${user.id}/`, { headers })
          ).status(),
        ).toBe(204);
      if (copy) {
        const latest = await (
          await page.request.get(`/api/clients/${copy.id}/`)
        ).json();
        expect(
          (
            await page.request.patch(`/api/clients/${copy.id}/`, {
              headers,
              data: { version: latest.version, active: false },
            })
          ).status(),
        ).toBe(200);
      }
    }
  });
