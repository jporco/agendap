import { test, expect } from "@playwright/test";

// Pinned to isolated QA; no operational appointment is read or edited.
test.use({ baseURL: "http://127.0.0.1:8021" });

for (const theme of ["light", "dark"]) {
  test(`administrator corrects completed price, text and crew (${theme})`, async ({ page }) => {
    test.setTimeout(60000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("/?date=2038-06-14");
    await page.evaluate(value => localStorage.setItem("agenda-theme", value), theme);
    await page.reload();
    await page.getByLabel("Usuário", { exact: true }).fill("androidqaadmin");
    await page.getByLabel("Senha", { exact: true }).fill("QA-only-admin-439482!");
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page.locator(".day-board")).toBeVisible();
    const headers = { "X-CSRFToken": (await (await page.request.get("/api/session/")).json()).csrf };
    const call = async (path: string, data?: unknown) => {
      const response = data === undefined ? await page.request.get(path) : await page.request.post(path, { headers, data });
      expect(response.ok(), await response.text()).toBeTruthy();
      return response.json();
    };
    const users: any[] = [];
    let job: any;
    const refresh = () => call(`/api/appointments/${job.id}/`);
    try {
      const token = Date.now();
      for (const kind of ["lead", "mate"]) users.push(await call("/api/users/", {
        username: `completed-${kind}-${token}`, password: "QA-completed-only-83927!",
        first_name: `${kind} QA ${token}`, role: "technician", is_technician: true,
      }));
      const clients = await call("/api/clients/"), services = await call("/api/services/");
      job = await call("/api/appointments/", {
        technician: users[0].id, client: clients.find((row: any) => row.code === "QA-ANDROID").id,
        service: services.find((row: any) => row.name === "Serviço Android QA").id,
        starts_at: "2038-06-14T15:00:00-03:00", ends_at: "2038-06-14T16:00:00-03:00",
        description: `Entregar monitor QA ${token}`, price: "180", initial_charges:[{label:"Peça QA original",amount:"10"}],
      });
      // Synthetic fixture only, never a real person's signature.
      const signature = await page.evaluate(() => {
        const canvas = document.createElement("canvas"); canvas.width = 500; canvas.height = 150;
        const c = canvas.getContext("2d")!; c.fillStyle = "white"; c.fillRect(0, 0, 500, 150);
        c.strokeStyle = "black"; c.lineWidth = 5; c.beginPath(); c.moveTo(30, 80);
        for (const [x, y] of [[100, 25], [180, 100], [260, 20], [380, 90]]) c.lineTo(x, y);
        c.stroke(); return canvas.toDataURL("image/png");
      });
      for (let i = 0; i < job.completion_requirements.minimum_photos; i++) {
        const response = await page.request.post(`/api/appointments/${job.id}/attachments/`, {
          headers, multipart: { file: { name: `qa-${i}.png`, mimeType: "image/png", buffer: Buffer.from(signature.split(",")[1], "base64") } },
        });
        expect(response.ok(), await response.text()).toBeTruthy();
      }
      job = await call(`/api/appointments/${job.id}/charges/`, {
        version: job.version, id: job.charges[0].id, collected: true,
      });
      job = await call(`/api/appointments/${job.id}/close/`, {
        version: (await refresh()).version, resolution: "Monitor entregue e testado no ambiente QA",
        recipient_name: "Recebedor QA", document_type: "CPF", recipient_document: "52998224725",
        signature, report_delivery: "none",
        checklist_answers: Object.fromEntries(job.completion_requirements.checklist.map((item: any) => [item.id, true])),
      });
      const immutable = [job.completed_at, job.work_started_at, job.identifier, job.has_signature];
      await page.getByRole("button", { name: "Atualizar agenda", exact: true }).click();
      await page.getByRole("button", { name: `Abrir atendimento #${job.identifier}: ${job.client_name}`, exact: true }).click();
      const panel = page.getByRole("dialog");
      await panel.getByRole("button", { name: "Corrigir atendimento concluído", exact: true }).click();
      await panel.getByRole("spinbutton", { name: "Valor do atendimento (R$)", exact: true }).fill("0");
      await panel.getByRole("textbox", { name: "O que deve ser feito", exact: true }).fill("QA revisão da entrega do monitor");
      await panel.getByRole("textbox", { name: "Serviço realizado", exact: true }).fill("Equipamento revisado após conferência");
      await panel.getByRole("textbox", { name: "Motivo da correção", exact: true }).fill("brinde");
      await panel.getByLabel("Descrição do valor extra 1",{exact:true}).fill("Peça QA corrigida");
      await panel.getByLabel("Valor extra 1 (R$)",{exact:true}).fill("12.50");
      await panel.getByRole("button",{name:"Adicionar valor extra",exact:true}).click();
      await panel.getByLabel("Descrição do valor extra 2",{exact:true}).fill("Adicional após conferência");
      await panel.getByLabel("Valor extra 2 (R$)",{exact:true}).fill("8");
      const saved = page.waitForResponse(r => r.url().endsWith(`/api/appointments/${job.id}/correct/`) && r.request().method() === "POST");
      await panel.getByRole("button", { name: "Salvar alterações", exact: true }).click();
      const result = await saved;
      expect(result.status(), await result.text()).toBe(200);
      expect(result.request().postDataJSON().charge_changes).toHaveLength(2);
      await expect(panel.getByText("QA revisão da entrega do monitor", { exact: true })).toBeVisible();
      job = await refresh(); expect(Number(job.price)).toBe(0); expect(job.status).toBe("completed");
      expect(job.charges.map((charge:any)=>charge.amount)).toEqual(["12.50","8.00"]);
      expect([job.completed_at, job.work_started_at, job.identifier, job.has_signature]).toEqual(immutable);
      await panel.getByRole("button", { name: "Corrigir atendimento concluído", exact: true }).click();
      await panel.getByRole("button", { name: "Mais de um técnico", exact: true }).click();
      await panel.getByRole("combobox", { name: "Técnico responsável", exact: true }).fill(users[1].name);
      await panel.getByRole("option", { name: users[1].name, exact: true }).click();
      await panel.getByRole("textbox", { name: "Motivo da correção", exact: true }).fill("Registrar segundo técnico que participou da entrega");
      const crewSaved = page.waitForResponse(r => r.url().endsWith(`/api/appointments/${job.id}/correct/`) && r.request().method() === "POST");
      await panel.getByRole("button", { name: "Salvar alterações", exact: true }).click();
      expect((await crewSaved).status()).toBe(200);
      await expect(panel.getByRole("button", { name: "Corrigir atendimento concluído", exact: true })).toBeVisible();
      job = await refresh(); expect(job.partner_ids).toEqual([users[1].id]);
      const history = await call(`/api/appointments/${job.id}/history/`);
      expect(history[0].details.changes.partners.after).toEqual([users[1].name]);
      expect(errors).toEqual([]);
      await page.screenshot({ path: test.info().outputPath(`completed-${theme}.png`), fullPage: true });
    } finally {
      if (job) {
        job = await refresh();
        const deleted = await page.request.post(`/api/appointments/${job.id}/permanent-delete/`, { headers, data: {
          version: job.version, reason: "Limpeza do teste isolado de correção QA",
        } });
        expect(deleted.status()).toBe(204);
      }
      for (const user of users) expect((await page.request.delete(`/api/users/${user.id}/`, { headers })).status()).toBe(204);
    }
  });
}
