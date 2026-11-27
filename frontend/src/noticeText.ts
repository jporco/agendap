import { dateTime } from "./api";
import type { Note } from "./types";

const kinds: Record<string, string> = {
  cancelled: "Cancelado",
  deleted: "Apagado",
  updated: "Alterado",
  rescheduled: "Reagendado",
  scheduled: "Agendado",
  corrected: "Corrigido",
  completed: "Concluído",
  working: "Em atendimento",
  traveling: "Em deslocamento",
};

export function noticeText(note: Note) {
  const context = note.context || {};
  if (note.kind === "dispatch_suggestion" && context.suggestion) {
    const suggestion = context.suggestion;
    return {
      title: "Sugestão de proximidade",
      lines: [
        `#${suggestion.identifier} · ${suggestion.client}`,
        `${suggestion.suggested} · ${suggestion.distance} m de outro atendimento`,
        dateTime(note.created_at),
      ],
    };
  }
  const title = context.identifier
    ? `#${context.identifier} · ${context.client_name || "Cliente"}`
    : note.message;
  const lines: string[] = [];
  if (context.identifier) {
    const kind = kinds[note.kind || ""] || note.message;
    lines.push(context.actor ? `${kind} · ${context.actor}` : kind);
  }
  const when = [
    context.technician_name,
    context.starts_at ? dateTime(context.starts_at) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  if (when) lines.push(when);
  if (!context.identifier && context.actor) lines.push(`Por ${context.actor}`);
  if (context.reason) lines.push(`Motivo: ${context.reason}`);
  if (
    note.message &&
    note.message !== title &&
    !lines.some((line) => line.includes(note.message))
  )
    lines.push(note.message);
  lines.push(dateTime(note.created_at));
  return { title, lines };
}
