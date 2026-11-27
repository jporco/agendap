import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { api, send, dateTime } from "./api";
import { ErrorBox, Panel } from "./components";
import { ResolveIssue } from "./fleetResolution";
import { FleetInspectionEvidence } from "./fleetInspectionEvidence";

export const fleetAlertChanged = () =>
  window.dispatchEvent(new Event("fleet-alerts-changed"));
type Alert = {
  id: number;
  vehicle_name: string;
  plate: string;
  actor: string;
  occurred_at: string;
  problems: string[];
};
export function FleetProblemAlerts({
  canResolve,
  canAcknowledge = true,
}: {
  canResolve: boolean;
  canAcknowledge?: boolean;
}) {
  const [resolving, setResolving] = useState<any>(null);
  const seen = useRef(new Set<number>());
  const [rows, setRows] = useState<Alert[]>([]),
    [detail, setDetail] = useState<any>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true,
      generation = 0;
    const load = () => {
      const request = ++generation;
      return api<{ results: Alert[] }>("/api/fleet/problem-alerts/")
        .then((r) => {
          if (active && request === generation)
            setRows(r.results.filter((row) => !seen.current.has(row.id)));
        })
        .catch((e) => {
          if (active && request === generation) setError(e.message);
        });
    };
    void load();
    window.addEventListener("fleet-alerts-changed", load);
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 15000);
    return () => {
      active = false;
      window.removeEventListener("fleet-alerts-changed", load);
      clearInterval(timer);
    };
  }, []);
  async function open(id: number) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      setDetail(await api(`/api/fleet/problem-alerts/${id}/`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function acknowledge() {
    if (busy || !detail || !canAcknowledge) return;
    setBusy(true);
    setError("");
    try {
      await send(`/api/fleet/problem-alerts/${detail.id}/`, {
        action: "acknowledge",
      });
      seen.current.add(detail.id);
      setRows((r) => r.filter((a) => a.id !== detail.id));
      setDetail(null);
      fleetAlertChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const inspection = detail?.inspection || detail?.offline;
  return (
    <section
      className="fleet-problem-alerts"
      aria-label="Problemas aguardando ciência"
    >
      <ErrorBox message={error} />
      {rows.length > 0 && <h2>Problemas relatados</h2>}
      <div className="fleet-alert-list">
        {rows.map((row) => (
          <button
            key={row.id}
            className="fleet-alert-row"
            disabled={busy}
            onClick={() => void open(row.id)}
          >
            <AlertTriangle size={20} />
            <span>
              <strong>
                {row.vehicle_name} · {row.plate}
              </strong>
              <span>{row.problems.join(" · ")}</span>
              <small>
                {row.actor} · {dateTime(row.occurred_at)}
              </small>
            </span>
            <ArrowRight size={17} />
          </button>
        ))}
      </div>
      {detail && (
        <Panel
          title={`Registro do problema · ${detail.vehicle_name}`}
          subtitle={`${detail.actor} · ${dateTime(detail.occurred_at)}`}
          onClose={() => {
            if (!busy) {
              setDetail(null);
              setResolving(null);
            }
          }}
          wide
        >
          <div className="panel-body fleet-inspection-history fleet-alert-detail">
            <ErrorBox message={error} />
            {resolving ? (
              <>
                <h3>Problemas deste registro</h3>
                {inspection?.notes && (
                  <p className="fleet-problem-notes">{inspection.notes}</p>
                )}
                {!!inspection?.photos?.length && (
                  <section aria-label="Fotos do registro do problema">
                    <h4>Fotos do registro</h4>
                    <div className="fleet-photo-history">
                      {inspection.photos.map((photo: any) => (
                        <a
                          key={photo.id}
                          href={photo.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <img
                            src={photo.url}
                            alt="Evidência do registro do problema"
                            loading="lazy"
                          />
                        </a>
                      ))}
                    </div>
                  </section>
                )}
                {(detail.issues || []).map((issue: any) => (
                  <section
                    key={issue.id}
                    className="fleet-problem-resolution-item"
                    aria-label={issue.description}
                  >
                    <header className="fleet-problem-heading">
                      <h3>{issue.description}</h3>
                      <span
                        className={`tag ${issue.state === "resolved" ? "green" : "orange"}`}
                      >
                        {issue.state === "resolved" ? "Resolvido" : "Pendente"}
                      </span>
                    </header>
                    <p className="muted fleet-problem-author">
                      Registrado por{" "}
                      {issue.occurrence?.actor || issue.actor || detail.actor} ·{" "}
                      {dateTime(
                        issue.occurrence?.reported_at ||
                          issue.created_at ||
                          detail.occurred_at,
                      )}
                    </p>
                    {issue.occurrence?.notes &&
                      issue.occurrence.notes !== inspection?.notes && (
                        <p>{issue.occurrence.notes}</p>
                      )}
                    {issue.state === "resolved" ? (
                      <div className="fleet-resolved-record">
                        <strong>Resolvido</strong>
                        <p>{issue.resolution}</p>
                        <small>
                          {issue.resolved_by} · {dateTime(issue.resolved_at)}
                        </small>
                      </div>
                    ) : (
                      <ResolveIssue
                        row={issue}
                        compact
                        openLabel="Resolver"
                        saveLabel="Concluir"
                        onSaved={async () => {
                          setDetail(
                            await api(
                              `/api/fleet/problem-alerts/${detail.id}/`,
                            ),
                          );
                          fleetAlertChanged();
                        }}
                      />
                    )}
                  </section>
                ))}
                <div className="fleet-alert-actions">
                  <button
                    className="button secondary"
                    onClick={() => setResolving(null)}
                  >
                    Voltar ao registro
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="fleet-problem-summary">
                  <AlertTriangle size={18} />
                  {detail.problems.join(" · ")}
                </p>
                {detail.description && <p>{detail.description}</p>}
                {inspection && (
                  <FleetInspectionEvidence inspection={inspection} />
                )}
                {detail.offline && (
                  <p className="fleet-evidence-receipt">
                    Registro no celular: {dateTime(detail.offline.occurred_at)}{" "}
                    · Recebido no servidor:{" "}
                    {dateTime(detail.offline.received_at)}
                    <br />
                    {detail.offline.note}
                  </p>
                )}
                <div className="fleet-alert-actions">
                  <button
                    className="button secondary"
                    disabled={busy || !canAcknowledge}
                    onClick={() => void acknowledge()}
                  >
                    Ciente
                  </button>
                  {canResolve &&
                    detail.issues?.some(
                      (issue: any) => issue.state !== "resolved",
                    ) && (
                      <button
                        className="button primary"
                        disabled={busy}
                        onClick={() => setResolving(true)}
                      >
                        Resolver problema
                      </button>
                    )}
                </div>
                <p className="muted">
                  Ciente retira o alerta desta conta sem resolver as avarias.
                </p>
              </>
            )}
          </div>
        </Panel>
      )}
    </section>
  );
}

export function FleetPolicy({ onSaved }: { onSaved: () => Promise<unknown> }) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    api("/api/fleet/policy/")
      .then((r) => {
        if (active) setData(r);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  return (
    <section className="fleet-policy">
      <h2>Regras de utilização</h2>
      <ErrorBox message={error} />
      {data && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              setData(await send("/api/fleet/policy/", data));
              await onSaved();
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            <input
              type="checkbox"
              disabled={busy}
              checked={data.checklist_required}
              onChange={(e) =>
                setData({ ...data, checklist_required: e.target.checked })
              }
            />
            <span>
              <strong>Checklist no primeiro uso do dia</strong>
              <small>
                Uma inspeção por veículo e dia. Não se repete a cada
                atendimento.
              </small>
            </span>
          </label>
          <label>
            <input
              type="checkbox"
              disabled={busy}
              checked={data.transfer_checklist_required}
              onChange={(e) =>
                setData({
                  ...data,
                  transfer_checklist_required: e.target.checked,
                })
              }
            />
            <span>
              <strong>Checklist na troca de responsável</strong>
              <small>
                Se outro técnico usou o carro desde a sua última inspeção, a
                nova retirada exige foto e quilometragem. O mesmo técnico, sem
                outra pessoa no meio, não repete.
              </small>
            </span>
          </label>
          <label>
            <input
              type="checkbox"
              disabled={busy}
              checked={data.pass_checklist_required}
              onChange={(e) =>
                setData({
                  ...data,
                  pass_checklist_required: e.target.checked,
                })
              }
            />
            <span>
              <strong>Checklist ao passar o carro para outro</strong>
              <small>
                Solicitar, entregar ou passar para outro técnico exige check-in
                (foto e km) na retirada de quem assume. Só devolver o carro não
                pede checklist.
              </small>
            </span>
          </label>
          <button className="button primary" disabled={busy}>
            Salvar regras
          </button>
        </form>
      )}
    </section>
  );
}
