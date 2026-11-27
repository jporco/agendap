import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Car, ChevronRight, MapPin, Navigation, Phone } from "lucide-react";
import { api, dateTime, send } from "./api";
import type { Note, ProximitySuggestion } from "./types";
import { ErrorBox, Field, Panel } from "./components";
import { vehicleAlertTitle, type VehicleDistanceNotice as RequestRow } from "./vehicleDistanceNotices";
import "./dispatchGeography.css";

type CoordinateCandidate = {
  label: string;
  city: string;
  latitude: number;
  longitude: number;
};
type Policy = {
  address: string;
  city: string;
  latitude: number | null;
  longitude: number | null;
  minimum_vehicle_distance: number;
  allow_vehicle_start_without_wait: boolean;
  dispatch_proximity: number;
};
type PolicyDraft = {
  address: string;
  city: string;
  latitude: string;
  longitude: string;
  minimum_vehicle_distance: string;
  allow_vehicle_start_without_wait: boolean;
  dispatch_proximity: string;
};
export type Suggestion = ProximitySuggestion;

function DispatchAlertSummary({
  title,
  description,
  icon,
  kind,
  onOpen,
}: {
  title: string;
  description: string;
  icon: ReactNode;
  kind: "vehicle" | "suggestion";
  onOpen: (trigger: HTMLButtonElement) => void;
}) {
  return (
    <button
      type="button"
      className={`dispatch-banner dispatch-alert-summary ${kind === "vehicle" ? "dispatch-vehicle-banner" : "dispatch-suggestion"}`}
      aria-haspopup="dialog"
      onClick={(event) => onOpen(event.currentTarget)}
    >
      <span className="dispatch-banner-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="dispatch-banner-copy">
        <strong>{title}</strong>
        <span>{description}</span>
      </span>
      <span className="dispatch-alert-open" aria-hidden="true">
        Ver avisos <ChevronRight size={15} />
      </span>
    </button>
  );
}

export function DispatchPolicy({
  canEdit,
  onSaved,
}: {
  canEdit: boolean;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<PolicyDraft>();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [candidates, setCandidates] = useState<CoordinateCandidate[]>();
  const [locating, setLocating] = useState(false);
  useEffect(() => {
    let active = true;
    api<Policy>("/api/dispatch/config/")
      .then((value) => {
        if (active)
          setDraft({
            address: value.address,
            city: value.city,
            latitude: String(value.latitude ?? ""),
            longitude: String(value.longitude ?? ""),
            minimum_vehicle_distance: String(value.minimum_vehicle_distance),
            allow_vehicle_start_without_wait:
              value.allow_vehicle_start_without_wait !== false,
            dispatch_proximity: String(value.dispatch_proximity),
          });
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  return (
    <section className="settings-form dispatch-policy">
      <h2>Localização e uso de carro</h2>
      <ErrorBox message={error} />
      {!draft && !error && (
        <p role="status" className="muted">
          Carregando configuração…
        </p>
      )}
      {!!draft && (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (!canEdit || busy) return;
            setBusy(true);
            setError("");
            setSaved(false);
            try {
              await send(
                "/api/dispatch/config/",
                {
                  ...draft,
                  latitude:
                    draft.latitude === "" ? null : Number(draft.latitude),
                  longitude:
                    draft.longitude === "" ? null : Number(draft.longitude),
                  minimum_vehicle_distance: Number(
                    draft.minimum_vehicle_distance,
                  ),
                  allow_vehicle_start_without_wait:
                    draft.allow_vehicle_start_without_wait,
                  dispatch_proximity: Number(draft.dispatch_proximity),
                },
                "PATCH",
              );
              setSaved(true);
              onSaved();
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <fieldset disabled={!canEdit || busy} className="form-grid">
            <Field label="Endereço da empresa" full>
              <input
                value={draft.address}
                maxLength={250}
                onChange={(e) => {
                  setCandidates(undefined);
                  setDraft({ ...draft, address: e.target.value });
                }}
              />
            </Field>
            {canEdit && (
              <div className="full">
                <button
                  type="button"
                  className="button secondary compact"
                  disabled={!draft.address.trim() || locating}
                  onClick={async () => {
                    setLocating(true);
                    setError("");
                    setCandidates(undefined);
                    try {
                      setCandidates(
                        await send<CoordinateCandidate[]>(
                          "/api/dispatch/config/locate/",
                          { address: draft.address },
                        ),
                      );
                    } catch (err) {
                      setError((err as Error).message);
                    } finally {
                      setLocating(false);
                    }
                  }}
                >
                  {locating ? "Buscando…" : "Buscar endereço no Photon"}
                </button>
                {candidates && (
                  <div className="dispatch-candidates">
                    {!candidates.length && (
                      <p className="muted">
                        Nenhuma correspondência encontrada.
                      </p>
                    )}
                    {candidates.map((row) => (
                      <button
                        type="button"
                        className="button secondary compact"
                        key={`${row.latitude},${row.longitude}`}
                        onClick={() => {
                          setDraft({
                            ...draft,
                            city: row.city || draft.city,
                            latitude: String(row.latitude),
                            longitude: String(row.longitude),
                          });
                          setCandidates(undefined);
                        }}
                      >
                        {row.label || `${row.latitude}, ${row.longitude}`}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <Field label="Município da empresa" full>
              <input
                value={draft.city}
                maxLength={120}
                onChange={(e) => setDraft({ ...draft, city: e.target.value })}
              />
            </Field>
            <Field label="Latitude">
              <input
                type="number"
                step="any"
                min={-90}
                max={90}
                value={draft.latitude}
                onChange={(e) =>
                  setDraft({ ...draft, latitude: e.target.value })
                }
              />
            </Field>
            <Field label="Longitude">
              <input
                type="number"
                step="any"
                min={-180}
                max={180}
                value={draft.longitude}
                onChange={(e) =>
                  setDraft({ ...draft, longitude: e.target.value })
                }
              />
            </Field>
            <Field label="Pedir autorização até (m)">
              <input
                required
                type="number"
                min={0}
                max={50000}
                value={draft.minimum_vehicle_distance}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    minimum_vehicle_distance: e.target.value,
                  })
                }
              />
            </Field>
            <Field label="Sugerir atendimentos próximos até (m)">
              <input
                required
                type="number"
                min={0}
                max={50000}
                value={draft.dispatch_proximity}
                onChange={(e) =>
                  setDraft({ ...draft, dispatch_proximity: e.target.value })
                }
              />
            </Field>
            <label className="checkbox-line full">
              <input
                type="checkbox"
                checked={draft.allow_vehicle_start_without_wait}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    allow_vehicle_start_without_wait: e.target.checked,
                  })
                }
              />
              Permitir iniciar com o carro sem aguardar confirmação
            </label>
          </fieldset>
          <p className="form-note">
            A distância é medida em linha reta. Use 0 para desativar a regra
            correspondente. Com a regra de carro ativa, endereços sem
            coordenadas também exigem autorização. Ligado: o técnico pode
            justificar e iniciar com o carro antes da autorização. Desligado:
            só inicia com o carro após autorização, ou segue sem carro.
          </p>
          {canEdit && (
            <button className="button primary" disabled={busy}>
              Salvar localização
            </button>
          )}
          {saved && (
            <span className="dispatch-saved" role="status">
              Configuração salva
            </span>
          )}
        </form>
      )}
    </section>
  );
}

export function DispatchAlerts({
  canView,
  canDecide,
  canAck,
  canSuggest,
  date,
  onOpen,
  onMap,
  onSuggestionsChanged,
}: {
  canView: boolean;
  canDecide: boolean;
  canAck: boolean;
  canSuggest: boolean;
  date: string;
  onOpen?: (id: number) => void;
  onMap?: () => void;
  onSuggestionsChanged: () => void;
}) {
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [suggestions, setSuggestions] = useState<{
    date: string;
    rows: Suggestion[];
  }>();
  const dismissedSuggestions = useRef(new Set<number>());
  const knownSuggestions = useRef(new Set<number>());
  const [acknowledging, setAcknowledging] = useState(false);
  const [suggestionError, setSuggestionError] = useState("");
  const [alertPanel, setAlertPanel] = useState<{
    kind: "vehicle" | "suggestion";
    id?: number;
  }>();
  const listSelection = useRef<number | undefined>(undefined);
  const alertTrigger = useRef<HTMLButtonElement | null>(null);
  const alertArea = useRef<HTMLDivElement>(null);
  const detailBack = useRef<HTMLButtonElement | null>(null);
  const alertList = useRef<HTMLUListElement>(null);
  const [decision, setDecision] = useState<{
    id: number;
    action: "deny" | "contact";
  }>();
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const responseId = useId();
  const responseTrigger = useRef<HTMLButtonElement | null>(null);
  const vehicleRevision = useRef(0);
  function openDecision(
    id: number,
    action: "deny" | "contact",
    trigger: HTMLButtonElement,
  ) {
    responseTrigger.current = trigger;
    setReason("");
    setError("");
    setDecision({ id, action });
  }
  function closeDecision() {
    setDecision(undefined);
    setReason("");
    setError("");
    responseTrigger.current?.focus();
  }
  useEffect(() => {
    if (!canView) return;
    let active = true;
    const refresh = () => {
      const revision = vehicleRevision.current;
      if (!document.hidden)
        void api<RequestRow[]>("/api/dispatch/vehicle-requests/")
          .then((rows) => {
            if (active && revision === vehicleRevision.current)
              setRequests(rows);
          })
          .catch(() => {});
    };
    refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [canView]);
  useEffect(() => {
    if (!canSuggest) return;
    let active = true;
    const refresh = () => {
      if (!document.hidden)
        void send<{ suggestions: Suggestion[] }>("/api/dispatch/suggestions/", {
          date,
        })
          .then((data) => {
            if (!active) return;
            setSuggestions({ date, rows: data.suggestions });
            let added = false;
            for (const { notification_id: id } of data.suggestions) {
              if (id && !knownSuggestions.current.has(id)) {
                knownSuggestions.current.add(id);
                added = true;
              }
            }
            if (added) onSuggestionsChanged();
          })
          .catch(() => {});
    };
    refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [canSuggest, date, onSuggestionsChanged]);
  const vehicleRows = canView ? requests : [];
  const nearbyRows =
    canSuggest && suggestions?.date === date
      ? suggestions.rows.filter(
          (row) =>
            !row.notification_id ||
            !dismissedSuggestions.current.has(row.notification_id),
        )
      : [];
  const vehiclePanel = alertPanel?.kind === "vehicle";
  const suggestionPanel = alertPanel?.kind === "suggestion";
  const row = vehiclePanel
    ? vehicleRows.find((request) => request.id === alertPanel.id)
    : vehicleRows[0];
  const hint = suggestionPanel
    ? nearbyRows.find((item) => item.notification_id === alertPanel.id)
    : nearbyRows[0];
  const showingDetail = vehiclePanel ? !!row : suggestionPanel && !!hint;

  function closeAlerts(restoreFocus = true) {
    const trigger = alertTrigger.current;
    alertTrigger.current = null;
    if (restoreFocus)
      requestAnimationFrame(() => {
        (trigger?.isConnected ? trigger : alertArea.current)?.focus({
          preventScroll: true,
        });
      });
    listSelection.current = undefined;
    setAlertPanel(undefined);
    setDecision(undefined);
    setReason("");
    setError("");
    setSuggestionError("");
  }

  function backToAlerts() {
    setAlertPanel((current) =>
      current && current === alertPanel ? { kind: current.kind } : current,
    );
    setDecision(undefined);
    setReason("");
    setError("");
    setSuggestionError("");
  }

  useEffect(() => {
    if (!alertPanel) return;
    if (showingDetail) detailBack.current?.focus();
    else if (listSelection.current !== undefined) {
      const previous = String(listSelection.current);
      const buttons = Array.from(
        alertList.current?.querySelectorAll("button") ?? [],
      );
      (
        buttons.find((button) => button.dataset.alertId === previous) ??
        buttons[0]
      )?.focus();
      listSelection.current = undefined;
    }
  }, [alertPanel, showingDetail]);

  useEffect(() => {
    if (
      (vehiclePanel && !vehicleRows.length) ||
      (suggestionPanel && !nearbyRows.length)
    )
      setAlertPanel(undefined);
  }, [vehiclePanel, suggestionPanel, vehicleRows.length, nearbyRows.length]);

  async function acknowledgeSuggestion(id: number) {
    setAcknowledging(true);
    setSuggestionError("");
    try {
      await send(`/api/dispatch/suggestions/${id}/`, {});
      dismissedSuggestions.current.add(id);
      setSuggestions(
        (current) =>
          current && {
            ...current,
            rows: current.rows.filter((row) => row.notification_id !== id),
          },
      );
      if (suggestionPanel) backToAlerts();
      onSuggestionsChanged();
    } catch (err) {
      setSuggestionError((err as Error).message);
    } finally {
      setAcknowledging(false);
    }
  }
  async function respond(id: number, action: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await send(`/api/dispatch/vehicle-requests/${id}/`, { action, reason });
      if (action !== "contact") {
        vehicleRevision.current++;
        setRequests((rows) => rows.filter((item) => item.id !== id));
        if (vehiclePanel) backToAlerts();
      }
      setDecision(undefined);
      setReason("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!vehicleRows.length && !nearbyRows.length) return null;
  const vehicleDetail = row && (
    <section
      className="dispatch-banner dispatch-vehicle-banner"
      aria-label="Solicitações de carro"
    >
      <span className="dispatch-banner-icon" aria-hidden="true">
        <Car size={17} />
      </span>
      <div className="dispatch-banner-copy">
        <strong>{vehicleAlertTitle(row)}</strong>
        <span>
          {row.requester} · {row.vehicle} · {row.client} ·{" "}
          {row.distance == null
            ? "Distância não confirmada"
            : `${row.distance} m`}
        </span>
        <span>{row.description}</span>
        <span>
          <b>Motivo</b> {row.reason}
          {row.offline_reason && ` · Sem internet: ${row.offline_reason}`}
        </span>
        <ErrorBox message={error} />
      </div>
      <div className="dispatch-actions">
        {!!onOpen && (
          <button
            type="button"
            className="button secondary compact"
            onClick={() => {
              if (vehiclePanel) closeAlerts(false);
              onOpen(row.appointment);
            }}
          >
            Abrir atendimento
          </button>
        )}
        {canAck && (!canDecide || row.state !== "pending") && (
          <button
            type="button"
            className="button secondary compact"
            disabled={busy}
            onClick={() => void respond(row.id, "acknowledge")}
          >
            Ciente
          </button>
        )}
        {canDecide && row.state === "pending" && (
          <>
            <button
              type="button"
              className="button secondary compact"
              disabled={busy}
              aria-expanded={
                decision?.id === row.id && decision.action === "contact"
              }
              aria-controls={responseId}
              onClick={(event) =>
                openDecision(row.id, "contact", event.currentTarget)
              }
            >
              Entrar em contato
            </button>
            <button
              type="button"
              className="button danger compact"
              disabled={busy}
              aria-expanded={
                decision?.id === row.id && decision.action === "deny"
              }
              aria-controls={responseId}
              onClick={(event) =>
                openDecision(row.id, "deny", event.currentTarget)
              }
            >
              Não permitir
            </button>
            <button
              type="button"
              className="button primary compact"
              disabled={busy || decision?.id === row.id}
              onClick={() => void respond(row.id, "approve")}
            >
              Autorizar
            </button>
          </>
        )}
      </div>
      {decision?.id === row.id && (
        <form
          key={decision.action}
          id={responseId}
          className="dispatch-response"
          onSubmit={(event) => {
            event.preventDefault();
            if (reason.trim()) void respond(row.id, decision.action);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !busy) {
              event.preventDefault();
              event.stopPropagation();
              closeDecision();
            }
          }}
        >
          <div className="dispatch-response-body">
            <Field
              label={
                decision.action === "deny"
                  ? "Motivo da negativa"
                  : "Mensagem ao técnico"
              }
            >
              <textarea
                autoFocus
                rows={2}
                maxLength={1000}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </Field>
            <div className="dispatch-response-actions">
              {decision.action === "contact" && row.phone && (
                <a
                  className="button secondary compact dispatch-phone"
                  href={`tel:${row.phone.replace(/[^+\d]/g, "")}`}
                >
                  <Phone size={14} /> {row.phone}
                </a>
              )}
              <button
                type="button"
                className="button secondary compact"
                disabled={busy}
                onClick={closeDecision}
              >
                Voltar
              </button>
              <button
                type="submit"
                className={`button compact ${decision.action === "deny" ? "danger" : "primary"}`}
                disabled={busy || !reason.trim()}
              >
                {decision.action === "deny"
                  ? "Enviar negativa"
                  : "Enviar no aplicativo"}
              </button>
            </div>
          </div>
        </form>
      )}
    </section>
  );
  const groupItems = vehiclePanel
    ? vehicleRows.map((item) => ({
        id: item.id,
        title: item.client,
        summary: `${item.requester} · ${item.vehicle} · ${vehicleAlertTitle(item)}`,
      }))
    : nearbyRows.map((item) => ({
        id: item.notification_id,
        title: `#${item.identifier} · ${item.client}`,
        summary: `${item.distance} m de ${item.nearby_client} · Sugestão: ${item.suggested}`,
      }));
  const groupTitle = vehiclePanel
    ? "Solicitações de carro"
    : "Atendimentos próximos";

  return (
    <div className="dispatch-alerts" ref={alertArea} tabIndex={-1}>
      {vehicleRows.length > 1 || (vehiclePanel && vehicleRows.length > 0) ? (
        <DispatchAlertSummary
          kind="vehicle"
          title="Solicitações de carro"
          description={
            vehicleRows.length === 1
              ? "1 aviso pendente"
              : `${vehicleRows.length} avisos pendentes`
          }
          icon={<Car size={17} />}
          onOpen={(trigger) => {
            alertTrigger.current = trigger;
            setAlertPanel({ kind: "vehicle" });
          }}
        />
      ) : (
        vehicleDetail
      )}
      {nearbyRows.length > 1 || (suggestionPanel && nearbyRows.length > 0) ? (
        <DispatchAlertSummary
          kind="suggestion"
          title="Atendimentos próximos"
          description={
            nearbyRows.length === 1
              ? "1 atendimento com sugestão de proximidade"
              : `${nearbyRows.length} atendimentos com sugestão de proximidade`
          }
          icon={<Navigation size={16} />}
          onOpen={(trigger) => {
            alertTrigger.current = trigger;
            setAlertPanel({ kind: "suggestion" });
          }}
        />
      ) : (
        hint && (
          <section
            className="dispatch-banner dispatch-suggestion"
            aria-label="Sugestões de proximidade"
          >
            <span className="dispatch-banner-icon" aria-hidden="true">
              <Navigation size={16} />
            </span>
            <div className="dispatch-banner-copy">
              <strong>Atendimentos próximos</strong>
              <span>
                {hint.client} e {hint.nearby_client} · {hint.distance} m.
                Confira a possibilidade de agendar com {hint.suggested}.
              </span>
              <ErrorBox message={suggestionError} />
            </div>
            <div className="dispatch-actions">
              {!!onOpen && (
                <button
                  type="button"
                  className="button secondary compact"
                  onClick={() => onOpen(hint.appointment)}
                >
                  Ver atendimento
                </button>
              )}
              {!!onMap && (
                <button
                  type="button"
                  className="button secondary compact"
                  onClick={onMap}
                >
                  <MapPin size={14} /> Mapa
                </button>
              )}
              {hint.notification_id && (
                <button
                  type="button"
                  className="button secondary compact"
                  disabled={acknowledging}
                  onClick={() =>
                    void acknowledgeSuggestion(hint.notification_id!)
                  }
                >
                  Ciente
                </button>
              )}
            </div>
          </section>
        )
      )}
      {alertPanel && groupItems.length > 0 && (
        <Panel
          title={groupTitle}
          className="dispatch-alert-panel"
          onClose={() => closeAlerts()}
          subtitle={
            groupItems.length === 1
              ? "1 aviso pendente"
              : `${groupItems.length} avisos pendentes`
          }
        >
          {showingDetail ? (
            <div className="panel-body dispatch-alert-detail">
              <button
                ref={detailBack}
                type="button"
                className="text-button dispatch-back"
                onClick={backToAlerts}
              >
                Voltar aos avisos
              </button>
              {vehiclePanel
                ? vehicleDetail
                : hint && (
                    <div className="dispatch-suggestion-detail">
                      <SuggestionComparison suggestion={hint} />
                      <ErrorBox message={suggestionError} />
                      <div className="dispatch-detail-actions">
                        {onMap && (
                          <button
                            type="button"
                            className="button secondary compact"
                            onClick={() => {
                              closeAlerts(false);
                              onMap();
                            }}
                          >
                            <MapPin size={14} /> Mapa
                          </button>
                        )}
                        {hint.notification_id && (
                          <button
                            type="button"
                            className="button secondary compact"
                            disabled={acknowledging}
                            onClick={() =>
                              void acknowledgeSuggestion(hint.notification_id!)
                            }
                          >
                            Ciente
                          </button>
                        )}
                        {onOpen && (
                          <button
                            type="button"
                            className="button primary compact"
                            onClick={() => {
                              closeAlerts(false);
                              onOpen(hint.appointment);
                            }}
                          >
                            Abrir atendimento
                          </button>
                        )}
                      </div>
                    </div>
                  )}
            </div>
          ) : (
            <ul ref={alertList} className="dispatch-alert-list">
              {groupItems.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    data-alert-id={item.id}
                    onClick={() => {
                      listSelection.current = item.id;
                      setAlertPanel({ kind: alertPanel.kind, id: item.id });
                    }}
                  >
                    <span>
                      <strong>{item.title}</strong>
                      <small>{item.summary}</small>
                    </span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
    </div>
  );
}

function SuggestionComparison({ suggestion }: { suggestion: Suggestion }) {
  return (
    <>
      <p>
        <strong>{suggestion.suggested}</strong> tem um atendimento a{" "}
        <strong>{suggestion.distance} m</strong> deste local.
      </p>
      <dl>
        <div>
          <dt>Atendimento sugerido para troca</dt>
          <dd>
            #{suggestion.identifier} · {suggestion.client}
          </dd>
          <dd>
            {dateTime(suggestion.starts_at)} · {suggestion.technician}
          </dd>
        </div>
        <div>
          <dt>Atendimento próximo</dt>
          <dd>
            #{suggestion.nearby_identifier} · {suggestion.nearby_client}
          </dd>
          <dd>
            {dateTime(suggestion.nearby_starts_at)} · {suggestion.suggested}
          </dd>
        </div>
      </dl>
    </>
  );
}

export function DispatchSuggestionPanel({
  note,
  onClose,
  onOpen,
}: {
  note: Note;
  onClose: () => void;
  onOpen?: (id: number) => void;
}) {
  const [current, setCurrent] = useState<{
    suggestion: Suggestion;
    active: boolean;
  }>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    api<{ suggestion: Suggestion; active: boolean }>(
      `/api/dispatch/suggestions/${note.id}/`,
      { signal: controller.signal },
    )
      .then((data) => {
        if (!controller.signal.aborted) setCurrent(data);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, [note.id]);
  const suggestion = current?.suggestion ?? note.context?.suggestion;
  return (
    <Panel title="Sugestão de proximidade" onClose={onClose}>
      <div className="panel-body dispatch-suggestion-detail">
        {suggestion && (
          <>
            <SuggestionComparison suggestion={suggestion} />
            {current?.active === false && (
              <p role="status" className="notice">
                A agenda mudou desde esta sugestão.
              </p>
            )}
            {!current && !error && (
              <p role="status" className="muted">
                Conferindo a disponibilidade atual…
              </p>
            )}
            <ErrorBox message={error} />
            {onOpen && (
              <button
                type="button"
                className="button primary compact"
                onClick={() => onOpen(suggestion.appointment)}
              >
                Abrir atendimento
              </button>
            )}
          </>
        )}
      </div>
    </Panel>
  );
}
