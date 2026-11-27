import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, Phone } from "lucide-react";
import { dateTime, statusLabels, time } from "../api";
import { ErrorBox, Field, Panel } from "../components";
import type { Appointment } from "../types";
import { vehicleAlertTitle, type VehicleRequestAction } from "../vehicleDistanceNotices";
import { VehicleRequestDetails } from "../vehicleRequestDetails";
import { monitorApi } from "./api";
import type { MonitorOperationalFeed, OperationalSelection } from "./MonitorOperationalAlerts";

const feedback: Record<VehicleRequestAction, string> = {
  approve: "Carro autorizado.", deny: "Negativa enviada ao técnico.",
  contact: "Mensagem enviada ao técnico.", acknowledge: "Ciência registrada.",
};

function AppointmentSummary({ id, onBack }: { id: number; onBack: () => void }) {
  const [job, setJob] = useState<Appointment>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void monitorApi<Appointment>(`/api/appointments/${id}/preview/`, {signal: controller.signal})
      .then(setJob).catch((err) => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [id]);

  return (
    <>
      <button type="button" className="button secondary compact monitor-alert-back" autoFocus onClick={onBack}>
        <ArrowLeft size={15} /> Voltar ao aviso
      </button>
      <ErrorBox message={error} />
      {!job && !error && <p className="muted" role="status">Carregando atendimento…</p>}
      {job && (
        <>
          <h3 className="monitor-alert-client">#{job.identifier} · {job.client_name}</h3>
          <dl className="vehicle-request-facts">
            <div><dt>Situação</dt><dd>{statusLabels[job.status] || job.status}</dd></div>
            <div><dt>Técnico</dt><dd>{job.technician_name}</dd></div>
            <div><dt>Agendamento</dt><dd>{dateTime(job.starts_at)}–{time(job.ends_at)}</dd></div>
            <div><dt>Serviço</dt><dd>{job.service_name}</dd></div>
          </dl>
          {job.client_address && <div className="vehicle-request-copy"><strong>Endereço</strong><p>{job.client_address}</p></div>}
          {job.description && <div className="vehicle-request-copy"><strong>Descrição</strong><p>{job.description}</p></div>}
          {job.resolution && <div className="vehicle-request-copy"><strong>Serviço realizado</strong><p>{job.resolution}</p></div>}
        </>
      )}
    </>
  );
}

export function MonitorAlertPanel({ feed, selection, canDecide, canAck, canOpen, canSuggest, onFeedback }: {
  feed: MonitorOperationalFeed;
  selection: OperationalSelection;
  canDecide: boolean; canAck: boolean; canOpen: boolean; canSuggest: boolean;
  onFeedback: (text: string) => void;
}) {
  const [jobId, setJobId] = useState<number>();
  const [action, setAction] = useState<Exclude<VehicleRequestAction, "acknowledge">>();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const back = useRef<HTMLButtonElement>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const vehicle = selection.kind === "vehicle" ? feed.vehicles.find((row) => row.id === selection.id) : undefined;
  const conflict = selection.kind === "conflict" ? feed.conflicts.find((row) => row.key === selection.key) : undefined;
  const suggestion = selection.kind === "nearby" ? feed.suggestions.find((row) => row.key === selection.key) : undefined;
  const group = selection.kind === "vehicles" ? feed.vehicles.filter((row) => selection.ids.includes(row.id)) : undefined;
  const title = jobId ? "Atendimento" : vehicle ? vehicleAlertTitle(vehicle) : conflict ? "Horários sobrepostos"
    : suggestion ? "Atendimentos próximos" : group ? "Solicitações de carro" : "Aviso atualizado";
  const mayDecide = vehicle?.state === "pending" && canDecide;
  const mayAcknowledge = !!vehicle && !mayDecide && canAck;

  useEffect(() => {
    if (action === "approve") back.current?.focus();
    else if (action) reasonInput.current?.focus();
  }, [action]);

  async function respond(choice: VehicleRequestAction) {
    if (!vehicle || busy || (choice === "acknowledge" ? !mayAcknowledge : !mayDecide)) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await feed.respond(vehicle.id, choice, reason.trim());
      if (choice === "contact") {
        setAction(undefined);
        setReason("");
        setMessage(feedback[choice]);
      } else {
        onFeedback(feedback[choice]);
        if (selection.kind === "vehicle" && selection.group)
          feed.choose({ kind: "vehicles", ids: selection.group });
        else feed.close();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function openAppointment(id: number) {
    setJobId(id);
    setAction(undefined);
    setError("");
  }

  function prepare(next: typeof action) {
    setAction(next);
    setReason("");
    setError("");
    setMessage("");
  }

  return (
    <Panel title={title} className="monitor-alert-panel" onClose={() => { if (!busy) feed.close(); }}
      subtitle={vehicle && !jobId ? `#${vehicle.identifier} · ${vehicle.client}` : undefined}>
      <div className="panel-body vehicle-request-info">
        {jobId ? <AppointmentSummary key={jobId} id={jobId} onBack={() => setJobId(undefined)} /> : (
          <>
            <ErrorBox message={error} />
            {message && <p className="monitor-alert-success" role="status">{message}</p>}
            {group && (
              <div className="monitor-alert-list">
                {!group.length && <p className="muted">Todos os avisos deste grupo foram tratados.</p>}
                {group.map((row) => (
                  <button type="button" key={row.id} onClick={() => feed.choose({kind:"vehicle", id:row.id, group:group.map((item) => item.id)})}>
                    <span><strong>{row.client}</strong><small>{vehicleAlertTitle(row)}</small></span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
            {vehicle && (
              <>
                {selection.kind === "vehicle" && selection.group && (
                  <button type="button" className="button secondary compact monitor-alert-back" data-initial-focus
                    disabled={busy} onClick={() => feed.choose({kind:"vehicles", ids:selection.group!})}>
                    <ArrowLeft size={15} /> Voltar aos avisos
                  </button>
                )}
                <VehicleRequestDetails row={vehicle} />
                {action && mayDecide ? (
                  <form className="monitor-alert-form" onSubmit={(event) => {
                    event.preventDefault();
                    if (action === "approve" || reason.trim()) void respond(action);
                  }}>
                    {action === "approve" ? (
                      <p>Autorizar {vehicle.requester} a usar {vehicle.vehicle} neste atendimento?</p>
                    ) : (
                      <Field label={action === "deny" ? "Motivo da negativa" : "Mensagem ao técnico"}>
                        <textarea ref={reasonInput} required maxLength={1000} rows={3} value={reason}
                          onChange={(event) => setReason(event.target.value)} />
                      </Field>
                    )}
                    <div className="monitor-alert-actions">
                      {action === "contact" && vehicle.phone && (
                        <a className="button secondary compact" href={`tel:${vehicle.phone.replace(/[^+\d]/g, "")}`}>
                          <Phone size={15} /> Ligar para o técnico
                        </a>
                      )}
                      <button ref={back} type="button" className="button secondary compact" disabled={busy}
                        onClick={() => prepare(undefined)}>Voltar</button>
                      <button type="submit" className={`button compact ${action === "deny" ? "danger" : "primary"}`}
                        disabled={busy || (action !== "approve" && !reason.trim())}>
                        {action === "approve" ? "Confirmar autorização" : action === "deny" ? "Enviar negativa" : "Enviar no aplicativo"}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="monitor-alert-actions">
                    {canOpen && <button type="button" className="button secondary compact" onClick={() => openAppointment(vehicle.appointment)}>Abrir atendimento</button>}
                    {mayAcknowledge && <button type="button" className="button primary compact" disabled={busy}
                      onClick={() => void respond("acknowledge")}>Ciente</button>}
                    {mayDecide && <>
                      <button type="button" className="button secondary compact" onClick={() => prepare("contact")}>Entrar em contato</button>
                      <button type="button" className="button secondary compact" onClick={() => prepare("deny")}>Não permitir</button>
                      <button type="button" className="button primary compact" onClick={() => prepare("approve")}>Autorizar</button>
                    </>}
                  </div>
                )}
              </>
            )}
            {(conflict || suggestion) && (
              <>
                <div className="vehicle-request-copy">
                  <strong>{conflict ? conflict.resource : `${suggestion!.distance} m entre os endereços`}</strong>
                  <p>{conflict ? `${time(conflict.window_start)}–${time(conflict.window_end)}`
                    : `Verifique a possibilidade de agendar com ${suggestion!.suggested}.`}</p>
                </div>
                <div className="monitor-alert-list">
                  {(conflict?.appointments ?? (suggestion ? [
                    {id: suggestion.appointment, identifier: suggestion.identifier, client: suggestion.client, technician: suggestion.technician},
                    {id: suggestion.nearby, identifier: suggestion.nearby_identifier, client: suggestion.nearby_client, technician: suggestion.suggested},
                  ] : [])).map((job) => (
                    <button type="button" key={job.id} onClick={() => openAppointment(job.id)}>
                      <span><strong>{job.client}</strong><small>#{job.identifier} · {job.technician}</small></span>
                      <ChevronRight size={16} aria-hidden="true" />
                    </button>
                  ))}
                </div>
                {suggestion && canSuggest && (
                  <div className="monitor-alert-actions">
                    <button type="button" className="button secondary compact" disabled={busy} onClick={async () => {
                      setBusy(true);
                      setError("");
                      try {
                        await feed.acknowledgeSuggestion(suggestion.key);
                        onFeedback("Sugestão marcada como ciente.");
                        feed.close();
                      } catch (err) { setError((err as Error).message); }
                      finally { setBusy(false); }
                    }}>Ciente</button>
                  </div>
                )}
              </>
            )}
            {!group && !vehicle && !conflict && !suggestion && <p className="muted">Este aviso já foi tratado ou deixou de estar disponível.</p>}
          </>
        )}
      </div>
    </Panel>
  );
}
