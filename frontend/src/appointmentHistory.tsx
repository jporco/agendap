import { useEffect, useState } from "react";
import { api, dateTime, statusLabels } from "./api";
import { actionLabel, AuditDetails, type AuditRow } from "./auditHistory";
import { ErrorBox } from "./components";
import type { Appointment, Event } from "./types";

const family = (kind: string) =>
  ({
    schedule: "scheduled",
    create: "scheduled",
    update: "updated",
    swap: "rescheduled",
    cancel: "cancelled",
    correct_completed: "corrected",
    correct: "corrected",
    undo_start: "start_reverted",
    vehicle: "vehicle_changed",
    mobile_delivered: "mobile_receipt",
    mobile_notice_delivered: "mobile_receipt",
    mobile_confirmed: "mobile_receipt",
  })[kind] || kind;
type Entry = {
  key: string;
  at: string;
  title: string;
  actor: string;
  event?: Event;
  audit?: AuditRow;
};
/** One-to-one pairing preserves repeated edits even when they share a minute. */
export function historyEntries(events: Event[], audits: AuditRow[]): Entry[] {
  const remaining = new Set(audits);
  const distance = (audit: AuditRow, event: Event) =>
    Math.min(
      ...[event.at, event.received_at]
        .filter((at): at is string => !!at)
        .map((at) => Math.abs(Date.parse(audit.at) - Date.parse(at))),
    );
  const rows: Entry[] = events.map((event) => {
    const audit = [...remaining]
      .filter(
        (a) =>
          a.actor === event.actor_name &&
          (family(a.action) === family(event.kind) ||
            (a.action === "update" && event.kind === "rescheduled")) &&
          distance(a, event) <= 5000,
      )
      .sort(
        (a, b) => distance(a, event) - distance(b, event) || a.id - b.id,
      )[0];
    if (audit) remaining.delete(audit);
    return {
      key: `event-${event.id}`,
      at: event.at,
      title: statusLabels[event.kind] || actionLabel(event.kind),
      actor: event.actor_name,
      event,
      audit,
    };
  });
  for (const audit of remaining)
    rows.push({
      key: `audit-${audit.id}`,
      at: audit.at,
      title: actionLabel(audit.action),
      actor: audit.actor,
      audit,
    });
  return rows.sort(
    (a, b) =>
      Date.parse(a.at) - Date.parse(b.at) ||
      a.key.localeCompare(b.key, undefined, { numeric: true }),
  );
}
const tones: Record<string, string> = {
  scheduled: "booking", rescheduled: "booking", updated: "edit", corrected: "edit",
  traveling: "execution", working: "execution", paused: "execution", resumed: "execution",
  vehicle_distance_requested: "execution", vehicle_distance_approved: "success",
  vehicle_distance_denied: "cancel", vehicle_distance_offline: "execution", vehicle_distance_contact: "receipt",
  vehicle_distance_justified: "execution", vehicle_distance_no_car: "execution", vehicle_distance_acknowledged: "receipt",
  mobile_receipt: "receipt", completed: "success", cancelled: "cancel", start_reverted: "cancel",
};
function compactDetails(source: Record<string, any>) {
  const details = Object.fromEntries(
    Object.entries(source).filter(
      ([key]) =>
        ![
          "identifier",
          "client_name",
          "technician_name",
          "technician_id",
          "client_id",
          "status",
          "starts_at",
        ].includes(key),
    ),
  );
  if (Object.keys(details.changes || {}).length) delete details.fields;
  if (
    !details.before ||
    !details.after ||
    typeof details.before !== "object" ||
    typeof details.after !== "object"
  )
    return details;
  const keys = Object.keys(details.after).filter(
    (key) =>
      JSON.stringify(details.before[key]) !==
      JSON.stringify(details.after[key]),
  );
  const { before, after, ...rest } = details;
  return keys.length
    ? {
        ...rest,
        before: Object.fromEntries(keys.map((k) => [k, before[k]])),
        after: Object.fromEntries(keys.map((k) => [k, after[k]])),
      }
    : rest;
}
export function AppointmentHistory({
  item,
  canAudit,
}: {
  item: Appointment;
  canAudit: boolean;
}) {
  const [audits, setAudits] = useState<AuditRow[]>([]),
    [busy, setBusy] = useState(canAudit),
    [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!canAudit) return;
    let live = true;
    setBusy(true);
    setError("");
    api<AuditRow[]>(`/api/appointments/${item.id}/history/`)
      .then((rows) => {
        if (live) setAudits(rows);
      })
      .catch((e) => {
        if (live) setError(e.message);
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [item.id, item.version, canAudit, attempt]);
  const receipts: Event[] = (item.mobile_deliveries || []).map((receipt) => ({
    id: -receipt.technician,
    kind: receipt.via_notification
      ? "mobile_notice_delivered"
      : receipt.initial_download
        ? "mobile_delivered"
        : "mobile_confirmed",
    at: receipt.received_at,
    received_at: receipt.confirmed_at,
    actor_name: receipt.technician_name,
    latitude: null,
    longitude: null,
    accuracy: null,
    note: `${receipt.delay_seconds === null ? "Horário do primeiro download anterior à atualização desconhecido." : `Após ${receipt.delay_seconds < 60 ? `${receipt.delay_seconds} segundos` : `${Math.floor(receipt.delay_seconds / 60)} min ${receipt.delay_seconds % 60} s`} do agendamento.`} Confirmação no servidor: ${dateTime(receipt.confirmed_at)}. Recebimento não comprova leitura.`,
  }));
  const events = [...item.events, ...receipts];
  if (!events.some((e) => e.kind === "scheduled"))
    events.unshift({
      id: 0,
      kind: "scheduled",
      at: item.created_at,
      actor_name: item.creator_name,
      latitude: null,
      longitude: null,
      accuracy: null,
      note: "",
    });
  const rows = historyEntries(events, audits);
  return (
    <section
      className="appointment-history"
      aria-label="Histórico do atendimento"
    >
      <header>
        <strong>Acontecimentos e alterações</strong>
        <span>Do primeiro registro à situação atual</span>
      </header>
      {["joint", "solo"].includes(item.execution_mode || "") && (
        <p className="form-note">
          {item.execution_mode === "joint"
            ? "Execução em conjunto: fotos, preenchimento e conclusão compartilhados."
            : "Execução individual: assinatura e conclusão independentes."}
        </p>
      )}
      {!item.mobile_deliveries?.length && (
        <p className="form-note">
          Recebimento pelo aplicativo ainda não confirmado; isso não indica que
          o técnico não recebeu.
        </p>
      )}
      <ErrorBox message={error} />
      {error && (
        <button
          type="button"
          className="text-button"
          onClick={() => setAttempt((n) => n + 1)}
        >
          Tentar novamente
        </button>
      )}
      {busy && (
        <p role="status" className="muted">
          Carregando detalhes das alterações…
        </p>
      )}
      <ol className="history-events">
        {rows.map((row) => {
          const details = row.audit ? compactDetails(row.audit.details) : null;
          const structured =
            details &&
            (Object.keys(details.changes || {}).length ||
              Object.keys(details.after || {}).length);
          const note = structured
            ? row.event?.note
                .split("\n")
                .filter(
                  (line) =>
                    !line.includes("→") && line.trim() !== details?.reason,
                )
                .join("\n")
                .trim()
            : row.event?.note;
          return (
            <li key={row.key} className={`history-event history-${tones[family(row.event?.kind || row.audit?.action || "")] || "neutral"}`}>
              <div className="history-event-heading">
                <strong>{row.title}</strong>
                <time dateTime={row.at}>{dateTime(row.at)}</time>
              </div>
              <p className="history-actor">
                Por {row.actor || "Sistema"}
              </p>
              {note && <p className="history-note">{note}</p>}
              {details && Object.keys(details).length > 0 && (
                <AuditDetails details={details} />
              )}
              {row.event && typeof row.event.latitude === "number" && (
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${row.event.latitude},${row.event.longitude}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Ver localização · ±{Math.round(row.event.accuracy || 0)} m
                </a>
              )}
              {row.event?.received_at &&
                Math.abs(
                  Date.parse(row.event.received_at) - Date.parse(row.at),
                ) >= 60000 && (
                  <small className="muted history-received">
                    Recebido no servidor em {dateTime(row.event.received_at)}
                  </small>
                )}
              {row.event &&
                row.event.latitude == null &&
                ["traveling", "working", "completed"].includes(
                  row.event.kind,
                ) && (
                  <small className="muted">
                    Sem localização registrada nesta etapa.
                  </small>
                )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
