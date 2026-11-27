import { expect, test } from "@playwright/test";
import { durationPresets } from "../src/duration";
import { noticeText } from "../src/noticeText";
import { shiftWindow } from "../src/schedule";

const hours = {
  agenda_hours: {
    "0": [
      { open: "08:30", close: "12:00", on_call: false },
      { open: "13:15", close: "18:00", on_call: false },
    ],
    "1": [{ open: "09:00", close: "17:00", on_call: false }],
    "6": [],
  },
  week_start: "07:00",
  week_end: "16:00",
};

test("morning and afternoon follow configured hours around lunch", () => {
  expect(shiftWindow("2030-05-20", hours, true, false)).toEqual({
    start: "08:30",
    end: "12:00",
    duration: 210,
  });
  expect(shiftWindow("2030-05-20", hours, false, true)).toEqual({
    start: "13:15",
    end: "18:00",
    duration: 285,
  });
  expect(shiftWindow("2030-05-20", hours, true, true)).toEqual({
    start: "08:30",
    end: "18:00",
    duration: 570,
  });
  expect(shiftWindow("2030-05-21", hours, true, false)?.duration).toBe(480);
  expect(shiftWindow("2030-05-26", hours, true, true)).toBeNull();
  expect(durationPresets).toEqual([
    10, 30, 60, 120, 180, 240, 300, 360, 420, 480, 540, 600, 660, 720,
  ]);
});

test("browser notice keeps the same fields as the bell item", () => {
  const text = noticeText({
    id: 1,
    appointment_id: 9,
    kind: "scheduled",
    message:
      "Novo atendimento #0026001: Cliente de teste com nome longo o suficiente para passar de uma linha curta",
    created_at: "2026-10-14T17:04:00-03:00",
    read: false,
    context: {
      identifier: "0026001",
      client_name: "Cliente de teste com nome longo",
      technician_name: "Diogo Meinardo",
      starts_at: "2026-10-14T17:00:00-03:00",
      actor: "Lua Jesus",
      reason: "Troca de nobreak",
    },
  });
  expect(text.title).toBe("#0026001 · Cliente de teste com nome longo");
  expect(text.lines.join("\n")).toContain("Agendado · Lua Jesus");
  expect(text.lines.join("\n")).toContain("Diogo Meinardo");
  expect(text.lines.join("\n")).toContain("Motivo: Troca de nobreak");
  expect(text.lines.join("\n")).toContain("Novo atendimento #0026001");
  expect(text.title.length + text.lines.join("\n").length).toBeGreaterThan(
    "Agenda atualizada".length,
  );
});
