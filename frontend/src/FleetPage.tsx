import AttachmentViewer, { type ViewerPhoto } from "./attachmentViewer";
import { canUse } from "./viewOnly";
import { ResolveIssue } from "./fleetResolution";
import {
  FleetIssueCorrection,
  FleetObservationCorrection,
} from "./fleetIssueCorrection";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { FuelPicker, FuelTank } from "./fuelPicker";
import {
  Car,
  Check,
  CheckCircle2,
  Camera,
  Plus,
  RefreshCw,
  Wrench,
  AlertTriangle,
  ArrowRightLeft,
  Download,
  ShieldCheck,
  Trash2,
  UserRound,
  Clock3,
  RotateCcw,
} from "lucide-react";
import { api, send, dateTime, money } from "./api";
import { Panel, Field, ErrorBox, Empty } from "./components";
import type { User } from "./types";
import "./fleet.css";

type Custody = {
  id: number;
  vehicle: number;
  vehicle_name: string;
  plate: string;
  user: number;
  user_name: string;
  started_at: string;
  ended_at: string | null;
  start_km: number | null;
  end_km: number | null;
  version: number;
  check_required?: boolean;
  end_notes?: string;
  release_reason?: string;
  inspections?: Inspection[];
  source_issue?: number;
};
type Photo = { id: string; position: string; url: string };
type Inspection = {
  id: number | string;
  kind: string;
  actor: string;
  created_at: string;
  odometer: number | null;
  fuel: string;
  answers: Record<string, boolean>;
  items?: Record<string, string>;
  notes: string;
  photos: Photo[];
};
type FleetCar = {
  id: number;
  name: string;
  plate: string;
  brand: string;
  year: number | null;
  odometer: number | null;
  next_maintenance_km: number | null;
  maintenance: boolean;
  active: boolean;
  version: number;
  notes: string;
  holder: Custody | null;
  legacy_use?: { user_name: string; identifier: string } | null;
  check_required: boolean;
  open_issues?: {
    id: number;
    item: string;
    description: string;
    state: string;
  }[];
  state: string;
  maintenance_due: boolean;
};
type RequestRow = {
  id: number;
  vehicle_name: string;
  plate: string;
  holder: number;
  holder_name: string;
  requester: number;
  requester_name: string;
  note: string;
  state: string;
  version: number;
};
import { FleetChecklist } from "./fleetChecklist";
import { FleetOfflineRecords } from "./fleetOffline";
import { FleetProblemAlerts, FleetPolicy } from "./fleetAlerts";
type Overview = {
  people?: {
    id: number;
    first_name: string;
    last_name: string;
    username: string;
  }[];
  enabled: boolean;
  vehicles: FleetCar[];
  own: Custody | null;
  requests: RequestRow[];
  items: Record<string, string>;
  checklist_ticket?: string;
  checklist_policy?: {
    checklist_required: boolean;
    transfer_checklist_required: boolean;
    pass_checklist_required: boolean;
  };
  positions: Record<string, string>;
  fuel: Record<string, string>;
  day: string;
};
const states: Record<string, string> = {
  available: "Disponível",
  in_use: "Em uso",
  maintenance: "Em manutenção",
  inactive: "Inativo",
  pending: "Pendente",
  analysis: "Em análise",
  resolved: "Resolvido",
  acknowledged: "Ciente",
  ready: "Carro devolvido",
  closed: "Encerrado",
};
const actionLabels = {
  pickup: "Retirar veículo",
  daily: "Inspeção diária",
  return: "Devolver veículo",
};
type Action = keyof typeof actionLabels;
type IssueRow = {
  id: number;
  vehicle: number;
  vehicle_name: string;
  description: string;
  item: string;
  state: string;
  actor: string;
  created_at: string;
  resolution: string;
  resolved_by: string | null;
  version: number;
  source?: { inspection: number; custody: number } | null;
  item_label?: string;
  occurrence_count?: number;
  last_reported_at?: string;
  latest_occurrence?: number | null;
  resolved_at?: string | null;
};
type InspectionDetail = Pick<
  Custody,
  | "vehicle_name"
  | "plate"
  | "user_name"
  | "inspections"
  | "source_issue"
  | "end_notes"
  | "release_reason"
> & { offline?: { occurred_at: string; received_at: string; note: string } };

export default function FleetPage({ user }: { user: User }) {
  const can = (p: string) => canUse(user, p);
  const [data, setData] = useState<Overview | null>(null),
    [tab, setTab] = useState("overview"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [odometerCar, setOdometerCar] = useState<FleetCar | null>(null),
    [edit, setEdit] = useState<FleetCar | "new" | null>(null),
    [operation, setOperation] = useState<{
      car: FleetCar;
      action: Action;
    } | null>(null),
    [photoIndex, setPhotoIndex] = useState<number | null>(null),
    [detail, setDetail] = useState<InspectionDetail | null>(null),
    [resultPage, setResultPage] = useState<{
      tab: string;
      query: string;
      rows: any[];
      next: number | null;
    } | null>(null),
    [rowsLoading, setRowsLoading] = useState(false),
    [offset, setOffset] = useState(0);
  const [vehicle, setVehicle] = useState(""),
    [person, setPerson] = useState(""),
    [from, setFrom] = useState(""),
    [to, setTo] = useState(""),
    [state, setState] = useState("");
  const [quickRecord, setQuickRecord] = useState<{
    car: FleetCar;
    kind: "issue" | "maintenance";
  } | null>(null);
  const [forceReturnCar, setForceReturnCar] = useState<FleetCar | null>(null);
  const [notice, setNotice] = useState("");
  const [issueStatus, setIssueStatus] = useState(""),
    [issueSearch, setIssueSearch] = useState(""),
    [issueQuery, setIssueQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setIssueQuery(issueSearch.trim()), 250);
    return () => clearTimeout(timer);
  }, [issueSearch]);
  const rowsGeneration = useRef(0);
  const sourceGeneration = useRef(0);
  const [sourceBusy, setSourceBusy] = useState<number | null>(null);
  const activeRowsKey = useRef("");
  const query = new URLSearchParams({
    ...(vehicle ? { vehicle } : {}),
    ...(person ? { user: person } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(tab === "issues"
      ? {
          ...(issueStatus ? { state: issueStatus } : {}),
          ...(issueQuery ? { q: issueQuery } : {}),
        }
      : state
        ? { state }
        : {}),
    offset: String(offset),
  }).toString();
  useLayoutEffect(() => {
    activeRowsKey.current = `${tab}:${query}`;
    setSourceBusy(null);
    return () => {
      activeRowsKey.current = "";
      sourceGeneration.current++;
    };
  }, [tab, query]);
  const currentPage =
    resultPage?.tab === tab && resultPage.query === query ? resultPage : null;
  const rows = currentPage?.rows ?? [],
    next = currentPage?.next ?? null;
  const openIssueInspection = async (row: IssueRow, occurrence?: number) => {
    if (!row.source && !occurrence) return;
    const generation = ++sourceGeneration.current;
    setSourceBusy(row.id);
    setError("");
    try {
      const source = await api<InspectionDetail>(
        occurrence
          ? `/api/fleet/issues/${row.id}/occurrences/${occurrence}/inspection/`
          : `/api/fleet/issues/${row.id}/inspection/`,
      );
      if (sourceGeneration.current !== generation) return;
      setDetail(source);
    } catch (e) {
      if (sourceGeneration.current === generation)
        setError((e as Error).message);
    } finally {
      if (sourceGeneration.current === generation) setSourceBusy(null);
    }
  };
  const load = useCallback(async () => {
    const result = await api<Overview>("/api/fleet/");
    setData(result);
  }, []);
  useEffect(() => {
    let active = true;
    const update = () => {
      if (active && !document.hidden)
        load().catch((e) => active && setError(e.message));
    };
    update();
    const timer = setInterval(update, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [load]);
  const loadRows = useCallback(async () => {
    const key = `${tab}:${query}`;
    if (activeRowsKey.current !== key) return;
    const generation = ++rowsGeneration.current;
    if (tab === "overview" || tab === "checklist" || tab === "offline") {
      setRowsLoading(false);
      return;
    }
    setRowsLoading(true);
    try {
      const result = await api(
        tab === "history"
          ? `/api/fleet/history/?${query}`
          : tab === "issues"
            ? `/api/fleet/issues/?${query}`
            : `/api/fleet/maintenance/?${query}`,
      );
      if (
        generation !== rowsGeneration.current ||
        activeRowsKey.current !== key
      )
        return;
      setResultPage({
        tab,
        query,
        rows: Array.isArray(result) ? result : result.results,
        next: result.next ?? null,
      });
    } catch (e) {
      if (
        generation === rowsGeneration.current &&
        activeRowsKey.current === key
      )
        throw e;
    } finally {
      if (
        generation === rowsGeneration.current &&
        activeRowsKey.current === key
      )
        setRowsLoading(false);
    }
  }, [tab, query, vehicle]);
  useEffect(() => {
    setError("");
    loadRows().catch((e) => setError(e.message));
  }, [loadRows]);
  useEffect(() => {
    const update = () => {
      Promise.all([load(), loadRows()]).catch((error) =>
        setError(error.message),
      );
    };
    window.addEventListener("fleet-alerts-changed", update);
    return () => window.removeEventListener("fleet-alerts-changed", update);
  }, [load, loadRows]);
  const refresh = async () => {
    await Promise.all([load(), loadRows()]);
  };
  async function act(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
      await refresh();
      setNotice("Alteração registrada na frota.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const filters = (key: string, value: string) => {
    setRowsLoading(true);
    setOffset(0);
    ({
      vehicle: setVehicle,
      person: setPerson,
      from: setFrom,
      to: setTo,
      state: setState,
    })[key]!(value);
  };
  const inspectionPhotos: ViewerPhoto[] = (detail?.inspections ?? []).flatMap((inspection) =>
    inspection.photos.map((photo) => ({
      id: 0,
      name: data?.positions[photo.position] || photo.position,
      description: "",
      uploaded_at: inspection.created_at,
      uploaded_by: inspection.actor,
      url: photo.url,
    })),
  ).map((photo, index) => ({ ...photo, id: index + 1 }));
  return (
    <div className="fleet-page">
      <header className="page-heading">
        <div>
          <span className="eyebrow">VEÍCULOS E RESPONSABILIDADE</span>
          <h1>Frota</h1>
          <p className="muted">
            Disponibilidade, inspeções e histórico dos veículos da empresa.
          </p>
        </div>
        <div className="fleet-actions">
          <button
            className="button secondary compact"
            onClick={() => void act(refresh)}
            disabled={busy}
          >
            <RefreshCw size={15} />
            Atualizar
          </button>
          {can("fleet_vehicles") && (
            <button
              className="button primary compact"
              onClick={() => setEdit("new")}
            >
              <Plus size={15} />
              Novo veículo
            </button>
          )}
        </div>
      </header>
      <ErrorBox message={error} />
      {notice && (
        <div className="fleet-success" role="status">
          <CheckCircle2 size={17} />
          {notice}
          <button className="text-button" onClick={() => setNotice("")}>
            Dispensar
          </button>
        </div>
      )}
      <nav className="page-tabs" aria-label="Seções da frota">
        {[
          ["overview", "Veículos"],
          [
            "history",
            can("fleet_reports") ? "Histórico da equipe" : "Meu histórico",
          ],
          ["issues", "Avarias e alertas"],
          ["offline", "Registros do celular"],
          ...(can("fleet_manage") ? [["checklist", "Checklist"]] : []),
          ...(can("fleet_view_maintenance") ? [["maintenance", "Manutenções"]] : []),
        ].map(([key, label]) => (
          <button
            key={key}
            className={tab === key ? "active" : ""}
            onClick={() => {
              setRowsLoading(
                !["overview", "checklist", "offline"].includes(key),
              );
              setTab(key);
              setOffset(0);
              setResultPage(null);
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {!data ? (
        <p className="muted" role="status">
          Carregando frota…
        </p>
      ) : (
        <>
          {!data.enabled && (
            <div className="notice fleet-actions">
              <ShieldCheck size={20} />
              <span>
                Operação de posse ainda desabilitada. O fluxo anterior dos
                atendimentos continua preservado.
              </span>
              {can("fleet_manage") && (
                <button
                  className="button primary"
                  disabled={busy}
                  onClick={() =>
                    void act(() =>
                      send("/api/fleet/settings/", { enabled: true }),
                    )
                  }
                >
                  Habilitar operação de frota
                </button>
              )}
            </div>
          )}
          {tab === "overview" && (
            <>
              {can("fleet_view_issues") ? (
                <FleetProblemAlerts
                  canResolve={can("fleet_resolve_issues")}
                  canAcknowledge={can("fleet_ack_issues")}
                />
              ) : null}
              <div className="fleet-summary">
                {[
                  [
                    "Veículos ativos",
                    data.vehicles.filter((v) => v.active).length,
                  ],
                  [
                    "Disponíveis",
                    data.vehicles.filter((v) => v.state === "available").length,
                  ],
                  [
                    "Em uso",
                    data.vehicles.filter((v) => v.holder || v.legacy_use)
                      .length,
                  ],
                  [
                    "Em manutenção",
                    data.vehicles.filter((v) => v.maintenance).length,
                  ],
                ].map(([label, value]) => (
                  <div key={label}>
                    <span>{label}</span>
                    <strong>{value}</strong>
                  </div>
                ))}
              </div>
              {data.own && (
                <div className="fleet-current">
                  <Car size={24} />
                  <div>
                    <strong>
                      Com você: {data.own.vehicle_name} · {data.own.plate}
                    </strong>
                    <span>
                      Desde {dateTime(data.own.started_at)}
                      {data.own.check_required
                        ? " · Checklist obrigatório pendente"
                        : " · Sem checklist obrigatório pendente"}
                    </span>
                  </div>
                </div>
              )}
              <div className="fleet-grid">
                {data.vehicles.map((car) => (
                  <article key={car.id} className="fleet-vehicle">
                    <header>
                      <div className="fleet-car-icon">
                        <Car size={27} />
                      </div>
                      <div>
                        <h2>{car.name}</h2>
                        <span className="fleet-plate">{car.plate}</span>
                      </div>
                      <span className={`fleet-state fleet-state-${car.state}`}>
                        {states[car.state]}
                      </span>
                    </header>
                    <dl>
                      <div>
                        <dt>Quilometragem</dt>
                        <dd>
                          {car.odometer === null
                            ? "Não informada"
                            : `${car.odometer.toLocaleString("pt-BR")} km`}
                        </dd>
                      </div>
                      <div>
                        <dt>Responsável atual</dt>
                        <dd>
                          {car.holder?.user_name ||
                            car.legacy_use?.user_name ||
                            "Sem responsável"}
                        </dd>
                      </div>
                      <div>
                        <dt>Próxima revisão</dt>
                        <dd
                          className={car.maintenance_due ? "fleet-warning" : ""}
                        >
                          {car.next_maintenance_km === null
                            ? "Não informada"
                            : `${car.next_maintenance_km.toLocaleString("pt-BR")} km${car.maintenance_due ? " · Revisão pendente" : ""}`}
                        </dd>
                      </div>
                    </dl>
                    {car.notes && <p className="fleet-notes">{car.notes}</p>}
                    {car.legacy_use && (
                      <p className="fleet-notes">
                        Em uso na O.S. #{car.legacy_use.identifier}, iniciada no
                        fluxo anterior. A retirada ficará disponível ao encerrar
                        esse uso.
                      </p>
                    )}
                    <div className="fleet-actions">
                      {data.enabled && can("fleet_use") && (
                        <>
                          {!car.holder &&
                            !data.own &&
                            car.state === "available" && (
                              <button
                                className="button primary"
                                onClick={() =>
                                  setOperation({ car, action: "pickup" })
                                }
                              >
                                Retirar veículo
                              </button>
                            )}
                          {car.holder?.user === user.id && (
                            <>
                              {data.own?.check_required && (
                                <button
                                  className="button primary"
                                  onClick={() =>
                                    setOperation({ car, action: "daily" })
                                  }
                                >
                                  Inspeção de hoje
                                </button>
                              )}
                              <button
                                className="button secondary"
                                onClick={() =>
                                  setOperation({ car, action: "return" })
                                }
                              >
                                Devolver veículo
                              </button>
                            </>
                          )}
                          {car.holder && car.holder.user !== user.id && (
                            <button
                              className="button secondary"
                              disabled={busy}
                              onClick={() =>
                                void act(() =>
                                  send("/api/fleet/requests/", {
                                    vehicle: car.id,
                                  }),
                                )
                              }
                            >
                              <ArrowRightLeft size={15} />
                              Solicitar entrega / troca
                            </button>
                          )}
                        </>
                      )}
                      {data.enabled &&
                        car.holder &&
                        can("fleet_force_return") && (
                          <button
                            className="button secondary"
                            disabled={busy}
                            onClick={() => setForceReturnCar(car)}
                          >
                            <RotateCcw size={15} />
                            Liberar para garagem
                          </button>
                        )}
                      {car.active && can("fleet_use") && (
                        <button
                          className="icon-button"
                          aria-label={`Registrar problema · ${car.name}`}
                          title="Registrar problema"
                          onClick={() => setQuickRecord({ car, kind: "issue" })}
                        >
                          <AlertTriangle size={18} />
                        </button>
                      )}
                      {car.active && can("fleet_maintenance") && (
                        <button
                          className="icon-button"
                          aria-label={`Registrar manutenção · ${car.name}`}
                          title="Registrar manutenção"
                          onClick={() =>
                            setQuickRecord({ car, kind: "maintenance" })
                          }
                        >
                          <Wrench size={18} />
                        </button>
                      )}
                      {can("fleet_vehicles") && (
                        <>
                          <button type="button" className="icon-button"
                            title="Corrigir quilometragem"
                            aria-label={`Corrigir quilometragem · ${car.name}`}
                            onClick={() => setOdometerCar(car)}>
                            KM
                          </button>
                          <button className="button secondary fleet-edit-vehicle"
                            onClick={() => setEdit(car)}>
                            Editar veículo
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                ))}
              </div>
              {!data.vehicles.length && (
                <Empty title="Nenhum veículo cadastrado" />
              )}
              {data.requests.length > 0 && (
                <section className="fleet-requests">
                  <h2>Solicitações de veículos</h2>
                  {data.requests.map((row) => (
                    <div className="fleet-request" key={row.id}>
                      <div>
                        <strong>
                          {row.vehicle_name} · {row.plate}
                        </strong>
                        <p>
                          {row.requester_name} solicitou a {row.holder_name} ·{" "}
                          {states[row.state] || row.state}
                        </p>
                        {row.note && <p>{row.note}</p>}
                      </div>
                      <div className="fleet-actions">
                        {row.holder === user.id && row.state === "pending" && (
                          <button
                            disabled={busy}
                            className="button primary"
                            onClick={() =>
                              void act(() =>
                                send(
                                  `/api/fleet/requests/${row.id}/`,
                                  {
                                    version: row.version,
                                    action: "acknowledge",
                                  },
                                  "PATCH",
                                ),
                              )
                            }
                          >
                            Confirmar ciência
                          </button>
                        )}
                        <button
                          className="button secondary"
                          disabled={busy}
                          onClick={() =>
                            void act(() =>
                              send(
                                `/api/fleet/requests/${row.id}/`,
                                { version: row.version, action: "cancel" },
                                "PATCH",
                              ),
                            )
                          }
                        >
                          Cancelar solicitação
                        </button>
                      </div>
                    </div>
                  ))}
                  <p className="muted">
                    A solicitação não transfere o carro. O responsável devolve;
                    quem recebe registra a retirada; o checklist segue as regras
                    configuradas.
                  </p>
                </section>
              )}
            </>
          )}
          {tab === "checklist" && can("fleet_manage") && (
            <>
              <FleetPolicy onSaved={load} />
              <FleetChecklist onSaved={load} />
            </>
          )}
          {tab === "offline" && <FleetOfflineRecords />}
          {tab !== "overview" && tab !== "checklist" && tab !== "offline" && (
            <>
              {tab === "issues" && (
                <div className="fleet-issues-heading">
                  <h2>Avarias registradas</h2>
                  <p className="muted">
                    Problemas relatados e acompanhamento da resolução.
                  </p>
                </div>
              )}
              <div
                className={`fleet-filters${tab === "issues" ? " fleet-issue-filters" : ""}`}
              >
                <Field label="Veículo">
                  <select
                    value={vehicle}
                    onChange={(e) => filters("vehicle", e.target.value)}
                  >
                    <option value="">Todos os veículos</option>
                    {data.vehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} · {v.plate}
                      </option>
                    ))}
                  </select>
                </Field>
                {tab === "issues" && (
                  <>
                    <Field label="Situação da avaria">
                      <select
                        value={issueStatus}
                        onChange={(e) => {
                          setOffset(0);
                          setIssueStatus(e.target.value);
                        }}
                      >
                        <option value="">Todas as situações</option>
                        <option value="pending">Pendente</option>
                        <option value="analysis">Em análise</option>
                        <option value="maintenance">Em manutenção</option>
                        <option value="resolved">Resolvida</option>
                      </select>
                    </Field>
                    <Field label="Pesquisar problemas">
                      <input
                        value={issueSearch}
                        placeholder="Item, observação ou veículo…"
                        onChange={(e) => {
                          setOffset(0);
                          setIssueSearch(e.target.value);
                        }}
                      />
                    </Field>
                    <IssueForm data={data} user={user} onSaved={refresh} />
                  </>
                )}
                {tab === "history" && (
                  <>
                    {can("fleet_reports") && (
                      <Field label="Responsável">
                        <select
                          value={person}
                          onChange={(e) => filters("person", e.target.value)}
                        >
                          <option value="">Todos os responsáveis</option>
                          {data.people?.map((p) => (
                            <option key={p.id} value={p.id}>
                              {`${p.first_name} ${p.last_name}`.trim() ||
                                p.username}
                            </option>
                          ))}
                        </select>
                      </Field>
                    )}
                    <Field label="De">
                      <input
                        type="date"
                        value={from}
                        onChange={(e) => filters("from", e.target.value)}
                      />
                    </Field>
                    <Field label="Até">
                      <input
                        type="date"
                        value={to}
                        onChange={(e) => filters("to", e.target.value)}
                      />
                    </Field>
                    <Field label="Situação">
                      <select
                        value={state}
                        onChange={(e) => filters("state", e.target.value)}
                      >
                        <option value="">Todas</option>
                        <option value="open">Em uso</option>
                        <option value="closed">Devolvidos</option>
                      </select>
                    </Field>
                    {can("fleet_reports") && (
                      <a
                        className="button secondary"
                        href={`/api/fleet/history/?${query}&export=csv`}
                      >
                        <Download size={16} />
                        Exportar página
                      </a>
                    )}
                  </>
                )}
              </div>
              {rowsLoading && (
                <p className="muted" role="status">
                  Carregando registros…
                </p>
              )}
              {tab === "history" && rows.length > 0 && (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Veículo / responsável</th>
                        <th>Retirada</th>
                        <th>Encerramento</th>
                        <th>Quilometragem</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.id}>
                          <td>
                            <strong>
                              {r.vehicle_name} · {r.plate}
                            </strong>
                            <small>{r.user_name}</small>
                          </td>
                          <td>{dateTime(r.started_at)}</td>
                          <td>
                            {r.ended_at ? dateTime(r.ended_at) : "Em uso"}
                            {r.release_reason === "automatic_midnight" && (
                              <small>
                                Liberação automática · devolução não registrada
                              </small>
                            )}
                            {r.release_reason === "forced_garage" && (
                              <small>
                                Liberado para a garagem · devolução não
                                registrada
                              </small>
                            )}
                          </td>
                          <td>
                            {r.start_km ?? "—"} → {r.end_km ?? "—"} km
                          </td>
                          <td>
                            <button
                              className="text-button"
                              onClick={() => setDetail(r)}
                            >
                              {r.inspections?.some((inspection: Inspection) => inspection.photos.length) ? "Inspeções e fotos" : "Inspeções"}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {tab === "issues" && (
                <>
                  <div
                    className="fleet-records fleet-issue-list"
                    aria-label="Avarias registradas"
                    aria-busy={rowsLoading}
                  >
                    {rows.map((r: IssueRow) => (
                      <IssueCard
                        key={r.id}
                        row={r}
                        plate={
                          data.vehicles.find((v) => v.id === r.vehicle)?.plate
                        }
                        canResolve={
                          can("fleet_view_issues") &&
                          can("fleet_resolve_issues")
                        }
                        canEdit={
                          can("fleet_view_issues") && can("fleet_edit_issues")
                        }
                        onSaved={refresh}
                        onOpenInspection={() => openIssueInspection(r)}
                        onOpenOccurrence={(id) => openIssueInspection(r, id)}
                        sourceBusy={sourceBusy === r.id}
                      />
                    ))}
                  </div>
                </>
              )}
              {tab === "maintenance" && (
                <>
                  {can("fleet_maintenance") && <MaintenanceForm data={data} user={user} onSaved={refresh} />}
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Veículo</th>
                          <th>Data / KM</th>
                          <th>Manutenção / oficina</th>
                          {can("fleet_view_costs") && <th>Custo</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r) => (
                          <tr key={r.id}>
                            <td>{r.vehicle_name}</td>
                            <td>
                              {r.day.split("-").reverse().join("/")} ·{" "}
                              {r.odometer} km
                            </td>
                            <td>
                              {r.description}
                              <small>{r.workshop}</small>
                            </td>
                            {can("fleet_view_costs") && (
                              <td>
                                {r.cost === null
                                  ? "Não informado"
                                  : money(r.cost)}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
              {!rowsLoading && !rows.length && !error && (
                <Empty
                  title={
                    tab === "issues"
                      ? "Nenhuma avaria encontrada"
                      : "Nenhum registro encontrado"
                  }
                />
              )}
              {(next !== null || offset > 0) && (
                <div className="fleet-actions">
                  <button
                    className="button secondary"
                    disabled={rowsLoading || offset === 0}
                    onClick={() => {
                      setRowsLoading(true);
                      setOffset(Math.max(0, offset - 50));
                    }}
                  >
                    Anterior
                  </button>
                  <button
                    className="button secondary"
                    disabled={rowsLoading || next === null}
                    onClick={() => {
                      setRowsLoading(true);
                      setOffset(next!);
                    }}
                  >
                    Próxima
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
      {quickRecord && data && (
        <Panel
          title={`${quickRecord.kind === "issue" ? "Registrar problema" : "Registrar manutenção"} · ${quickRecord.car.name}`}
          onClose={() => setQuickRecord(null)}
        >
          <div className="panel-body">
            {quickRecord.kind === "issue" ? (
              <IssueForm
                data={{ ...data, vehicles: [quickRecord.car] }}
                user={user}
                initialOpen
                onSaved={async () => {
                  setQuickRecord(null);
                  await refresh();
                }}
              />
            ) : (
              <MaintenanceForm
                data={{ ...data, vehicles: [quickRecord.car] }}
                user={user}
                initialOpen
                onSaved={async () => {
                  setQuickRecord(null);
                  await refresh();
                }}
              />
            )}
          </div>
        </Panel>
      )}
      {odometerCar && (
        <OdometerEditor car={odometerCar} onClose={() => setOdometerCar(null)}
          onSaved={async () => {
            setOdometerCar(null);
            await refresh();
          }} />
      )}
      {edit && (
        <VehicleEditor
          car={edit}
          user={user}
          onClose={() => setEdit(null)}
          onSaved={async () => {
            setEdit(null);
            await refresh();
          }}
        />
      )}
      {operation && data && (
        <InspectionForm
          {...operation}
          data={data}
          onClose={() => setOperation(null)}
          onSaved={async () => {
            setOperation(null);
            await refresh();
            setNotice("Operação concluída e registrada no histórico.");
          }}
        />
      )}
      {forceReturnCar && (
        <Panel
          title="Liberar para a garagem"
          subtitle={`${forceReturnCar.name} · ${forceReturnCar.plate}`}
          onClose={() => !busy && setForceReturnCar(null)}
        >
          <div className="panel-body">
            <p>
              Liberar{" "}
              <strong>
                {forceReturnCar.name} · {forceReturnCar.plate}
              </strong>{" "}
              para a garagem?
            </p>
            <p className="muted">
              O responsável atual (
              {forceReturnCar.holder?.user_name || "desconhecido"}) deixa de
              ficar com o carro. O veículo volta a disponível, o histórico é
              preservado e a liberação fica registrada no seu nome. Quilometragem
              e combustível de devolução não são inventados.
            </p>
            <ErrorBox message={error} />
            <div className="form-footer">
              <button
                type="button"
                className="button secondary"
                autoFocus
                disabled={busy}
                onClick={() => setForceReturnCar(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="button danger"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await send(
                      `/api/fleet/vehicles/${forceReturnCar.id}/force-return/`,
                      { version: forceReturnCar.version },
                    );
                    setForceReturnCar(null);
                  })
                }
              >
                <RotateCcw size={16} />
                {busy ? "Liberando…" : "Confirmar liberação"}
              </button>
            </div>
          </div>
        </Panel>
      )}
      {photoIndex !== null && inspectionPhotos.some((photo) => photo.id === photoIndex) && (
        <AttachmentViewer attachments={inspectionPhotos} selectedId={photoIndex}
          onSelect={setPhotoIndex} onClose={() => setPhotoIndex(null)}
          returnFocus={() => {}} allowFullScreen />
      )}
      {detail && data && (
        <Panel
          title={`${detail.vehicle_name} · ${detail.plate}`}
          subtitle={[
            detail.user_name,
            detail.source_issue
              ? `Inspeção de origem · Avaria #${detail.source_issue}`
              : "",
          ]
            .filter(Boolean)
            .join(" · ")}
          onClose={() => { setPhotoIndex(null); setDetail(null); }}
          wide
        >
          <div className="panel-body fleet-inspection-history">
            {detail.inspections?.map((i) => (
              <section key={i.id}>
                <h3>{actionLabels[i.kind as Action] || i.kind}</h3>
                <p>
                  {dateTime(i.created_at)} · {i.actor} · {i.odometer} km ·{" "}
                  <FuelTank value={i.fuel} />
                  {data.fuel[i.fuel]}
                </p>
                <div className="fleet-answer-grid">
                  {Object.entries(i.answers).map(([key, ok]) => (
                    <span
                      key={key}
                      className={ok ? "fleet-ok" : "fleet-warning"}
                    >
                      {ok ? <Check size={15} /> : <AlertTriangle size={15} />}{" "}
                      {i.items?.[key] || key}
                    </span>
                  ))}
                </div>
                {i.notes && <p>{i.notes}</p>}
                <div className="fleet-photo-history">
                  {i.photos.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className="fleet-photo-button"
                      aria-label={`Abrir foto ${data.positions[p.position] || p.position}`}
                      onClick={() => setPhotoIndex(inspectionPhotos.find((photo) => photo.url === p.url)?.id ?? null)}
                    >
                      <img
                        src={p.url}
                        alt={data.positions[p.position] || p.position}
                        loading="lazy"
                      />
                      <span>{data.positions[p.position] || p.position}</span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
            {!detail.inspections?.length && (
              <p className="muted">
                {detail.release_reason === "automatic_midnight" ||
                detail.release_reason === "forced_garage"
                  ? "Nenhum checklist anexado a este uso."
                  : "Checklist anterior do mesmo responsável permaneceu válido nesta retirada."}
              </p>
            )}
            {detail.end_notes && (
              <p>
                {detail.release_reason === "automatic_midnight"
                  ? "Encerramento pelo sistema"
                  : detail.release_reason === "forced_garage"
                    ? "Liberação para a garagem"
                    : "Observações da devolução"}
                : {detail.end_notes}
              </p>
            )}
            {detail.offline && (
              <p className="fleet-evidence-receipt">
                Registro no celular: {dateTime(detail.offline.occurred_at)} ·
                Recebido: {dateTime(detail.offline.received_at)}
                <br />
                {detail.offline.note}
              </p>
            )}
          </div>
        </Panel>
      )}
    </div>
  );
}

function OdometerEditor({ car, onClose, onSaved }: {
  car: FleetCar;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Panel title="Corrigir quilometragem" subtitle={`${car.name} · ${car.plate}`} onClose={onClose}>
      <form className="panel-body" onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        const data = new FormData(event.currentTarget);
        setBusy(true);
        setError("");
        try {
          await send(`/api/fleet/vehicles/${car.id}/`, {
            odometer: Number(data.get("odometer")),
            reason: String(data.get("reason")).trim(),
            version: car.version,
          }, "PATCH");
          await onSaved();
        } catch (failure) {
          setError((failure as Error).message);
        } finally {
          setBusy(false);
        }
      }}>
        <ErrorBox message={error} />
        <Field label="Quilometragem atual (km)">
          <input name="odometer" type="number" required min={0} max={99999999}
            defaultValue={car.odometer ?? ""} />
        </Field>
        <Field label="Motivo da correção">
          <textarea name="reason" required minLength={5} maxLength={500} />
        </Field>
        <div className="fleet-actions">
          <button type="button" className="button secondary" onClick={onClose}>Cancelar</button>
          <button className="button primary" disabled={busy}>Salvar quilometragem</button>
        </div>
      </form>
    </Panel>
  );
}

function VehicleEditor({
  car,
  user,
  onClose,
  onSaved,
}: {
  car: FleetCar | "new";
  user: User;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const initial =
    car === "new"
      ? {
          name: "",
          plate: "",
          brand: "",
          year: "",
          odometer: "",
          next_maintenance_km: "",
          notes: "",
          active: true,
          maintenance: false,
        }
      : {
          ...car,
          year: car.year ?? "",
          odometer: car.odometer ?? "",
          next_maintenance_km: car.next_maintenance_km ?? "",
        };
  const [form, setForm] = useState(initial),
    [reason, setReason] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [deleting, setDeleting] = useState(false);
  const update = (key: string, value: any) =>
    setForm((current) => ({ ...current, [key]: value }));
  return (
    <Panel
      title={
        deleting
          ? "Apagar veículo"
          : car === "new"
            ? "Novo veículo"
            : "Editar veículo"
      }
      onClose={() => {
        if (!busy) deleting ? setDeleting(false) : onClose();
      }}
      wide
    >
      {deleting && car !== "new" ? (
        <div className="panel-body">
          <ErrorBox message={error} />
          <p>
            Apagar{" "}
            <strong>
              {car.name} · {car.plate}
            </strong>{" "}
            da frota?
          </p>
          <p className="muted">
            O veículo deixa de aparecer para seleção. Atendimentos, checklists,
            fotos e demais históricos permanecem preservados. Veículos em uso ou
            vinculados a atendimentos abertos precisam ser liberados antes.
          </p>
          <div className="form-footer">
            <button
              type="button"
              className="button secondary"
              autoFocus
              disabled={busy}
              onClick={() => {
                setDeleting(false);
                setError("");
              }}
            >
              Voltar à edição
            </button>
            <button
              type="button"
              className="button danger"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  await send(
                    `/api/fleet/vehicles/${car.id}/`,
                    { version: car.version },
                    "DELETE",
                  );
                  await onSaved();
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Trash2 size={16} />
              {busy ? "Apagando…" : "Confirmar exclusão"}
            </button>
          </div>
        </div>
      ) : (
        <form
          className="panel-body"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              const payload = {
                name: form.name,
                plate: form.plate.trim().toUpperCase(),
                brand: form.brand,
                year: form.year === "" ? null : Number(form.year),
                odometer: form.odometer === "" ? null : Number(form.odometer),
                next_maintenance_km:
                  form.next_maintenance_km === ""
                    ? null
                    : Number(form.next_maintenance_km),
                notes: form.notes,
                ...(user.capabilities.fleet_manage
                  ? { active: form.active, maintenance: form.maintenance }
                  : {}),
                ...(car !== "new" ? { version: car.version, reason } : {}),
              };
              await send(
                car === "new"
                  ? "/api/fleet/vehicles/"
                  : `/api/fleet/vehicles/${car.id}/`,
                payload,
                car === "new" ? "POST" : "PATCH",
              );
              await onSaved();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <ErrorBox message={error} />
          <div className="fleet-form-grid">
            {[
              ["name", "Nome do veículo", "text"],
              ["plate", "Placa", "text"],
              ["brand", "Marca", "text"],
              ["year", "Ano", "number"],
              ["odometer", "Quilometragem atual", "number"],
              ["next_maintenance_km", "Próxima revisão (KM)", "number"],
            ].map(([key, label, type]) => (
              <Field key={key} label={label}>
                <input
                  type={type}
                  min={key === "year" ? 1900 : 0}
                  max={key === "year" ? 2100 : undefined}
                  required={["name", "plate"].includes(key)}
                  value={String(form[key as keyof typeof form] ?? "")}
                  onChange={(e) => update(key, e.target.value)}
                />
              </Field>
            ))}
          </div>
          <Field label="Observações">
            <textarea
              maxLength={5000}
              value={form.notes}
              onChange={(e) => update("notes", e.target.value)}
            />
          </Field>
          {user.capabilities.fleet_manage && (
            <div className="fleet-actions">
              <label>
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => update("active", e.target.checked)}
                />{" "}
                Ativo
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={form.maintenance}
                  onChange={(e) => update("maintenance", e.target.checked)}
                />{" "}
                Indisponível para manutenção
              </label>
            </div>
          )}
          {car !== "new" && (
            <Field label="Motivo da correção do hodômetro">
              <input
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
          )}
          <div className="form-footer">
            {car !== "new" && user.capabilities.fleet_manage && (
              <button
                type="button"
                className="button danger"
                disabled={busy}
                onClick={() => {
                  setError("");
                  setDeleting(true);
                }}
              >
                <Trash2 size={16} />
                Apagar veículo
              </button>
            )}
            <button
              type="button"
              className="button secondary"
              onClick={onClose}
              disabled={busy}
            >
              Fechar
            </button>
            <button className="button primary" disabled={busy}>
              Salvar veículo
            </button>
          </div>
        </form>
      )}
    </Panel>
  );
}

function InspectionForm({
  car,
  action,
  data,
  onClose,
  onSaved,
}: {
  car: FleetCar;
  action: Action;
  data: Overview;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const required =
    action === "daily" || (action === "pickup" && car.check_required);
  const schema = useRef({
    items: data.items,
    ticket: data.checklist_ticket,
  }).current;
  const [check, setCheck] = useState(required),
    [km, setKm] = useState(""),
    [fuel, setFuel] = useState(""),
    [notes, setNotes] = useState(""),
    [answers, setAnswers] = useState<Record<string, boolean | null>>(() =>
      Object.fromEntries(
        Object.keys(schema.items).map((k) => [
          k,
          car.open_issues?.some((issue) => issue.item === k) ? false : null,
        ]),
      ),
    ),
    [files, setFiles] = useState<Record<string, File>>({}),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState("");
  const receipt = useRef(crypto.randomUUID()),
    uploads = useRef<Record<string, { file: File; id: string }>>({}),
    locked = useRef(false),
    payload = useRef<any>(null);
  const currentVersion = useRef(car.version);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  useEffect(() => {
    const urls = Object.fromEntries(
      Object.entries(files).map(([key, file]) => [
        key,
        URL.createObjectURL(file),
      ]),
    );
    setPreviews(urls);
    return () => Object.values(urls).forEach(URL.revokeObjectURL);
  }, [files]);
  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (!payload.current) {
        if (required && !km.trim())
          throw new Error(
            "Informe a quilometragem atual para concluir o checklist obrigatório.",
          );
        if (
          check &&
          (Object.values(answers).some((v) => v === null) ||
            Object.keys(data.positions)
              .filter((k) => k !== "note")
              .some((k) => !files[k]))
        )
          throw new Error(
            "Responda todos os itens e adicione as cinco fotos obrigatórias.",
          );
        const ids: string[] = [];
        if (check)
          for (const [position, file] of Object.entries(files)) {
            setProgress(`Enviando foto: ${data.positions[position]}`);
            if (uploads.current[position]?.file !== file) {
              const form = new FormData();
              form.append("vehicle", String(car.id));
              form.append("position", position);
              form.append("file", file);
              const saved = await api<Photo>("/api/fleet/photos/", {
                method: "POST",
                body: form,
              });
              uploads.current[position] = { file, id: saved.id };
            }
            ids.push(uploads.current[position].id);
          }
        payload.current = {
          vehicle: car.id,
          action,
          version: currentVersion.current,
          request_id: receipt.current,
          odometer: km.trim() ? Number(km) : null,
          fuel,
          notes,
          ...(check
            ? {
                answers,
                photos: ids,
                ...(schema.ticket ? { checklist_ticket: schema.ticket } : {}),
              }
            : {}),
        };
        locked.current = true;
      }
      setProgress("Confirmando operação…");
      await send("/api/fleet/operate/", payload.current);
      await onSaved();
    } catch (e) {
      const status = (e as Error & { status?: number }).status;
      if (status && status < 500) {
        locked.current = false;
        payload.current = null;
        if (status === 409) {
          const updated = await api<Overview>("/api/fleet/").catch(() => null);
          currentVersion.current =
            updated?.vehicles.find((v) => v.id === car.id)?.version ??
            currentVersion.current;
        }
      }
      setError(
        (e as Error).message +
          (locked.current
            ? " Se a conexão caiu, tente confirmar novamente; o mesmo registro será recuperado sem duplicar."
            : ""),
      );
    } finally {
      setBusy(false);
      setProgress("");
    }
  }
  return (
    <Panel
      title={actionLabels[action]}
      subtitle={`${car.name} · ${car.plate}`}
      onClose={onClose}
      wide
    >
      <form className="panel-body" onSubmit={save}>
        <ErrorBox message={error} />
        <p className="muted">
          {required
            ? "Inspeção necessária na primeira utilização do dia ou após mudança de responsável."
            : action === "return"
              ? "A devolução encerra sua posse do carro. A inspeção do próximo responsável segue as regras configuradas."
              : "Não há checklist obrigatório pendente para esta retirada. Você pode registrar uma inspeção se necessário."}
        </p>
        <fieldset disabled={busy || locked.current} className="fleet-fieldset">
          <div className="fleet-form-grid">
            <Field label="Quilometragem">
              <input
                type="number"
                min={car.odometer ?? 0}
                max={99999999}
                value={km}
                required={required}
                onChange={(e) => setKm(e.target.value)}
              />
            </Field>
            <FuelPicker value={fuel} onChange={setFuel} labels={data.fuel} />
          </div>
          {!required && (
            <label className="fleet-check-option">
              <input
                type="checkbox"
                checked={check}
                onChange={(e) => setCheck(e.target.checked)}
              />{" "}
              Registrar também um novo checklist e fotos
            </label>
          )}
          {check && (
            <>
              <div className="fleet-section-title">
                <h3>Situação do veículo</h3>
                <button
                  className="button secondary"
                  type="button"
                  onClick={() =>
                    setAnswers(
                      Object.fromEntries(
                        Object.keys(schema.items).map((k) => [
                          k,
                          car.open_issues?.some((issue) => issue.item === k)
                            ? false
                            : true,
                        ]),
                      ),
                    )
                  }
                >
                  <CheckCircle2 size={16} />
                  Tudo normal
                </button>
              </div>
              <div className="fleet-checklist">
                {Object.entries(schema.items).map(([key, label]) => (
                  <div className="fleet-check-item" key={key}>
                    <strong>{label}</strong>
                    <div role="group" aria-label={label}>
                      <button
                        type="button"
                        className={answers[key] === true ? "selected ok" : ""}
                        aria-pressed={answers[key] === true}
                        onClick={() =>
                          setAnswers((a) => ({ ...a, [key]: true }))
                        }
                      >
                        <Check size={15} />
                        Normal
                      </button>
                      <button
                        type="button"
                        className={
                          answers[key] === false ? "selected problem" : ""
                        }
                        aria-pressed={answers[key] === false}
                        onClick={() =>
                          setAnswers((a) => ({ ...a, [key]: false }))
                        }
                      >
                        <AlertTriangle size={15} />
                        Problema
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <h3>Fotos do veículo</h3>
              <div className="fleet-photo-grid">
                {Object.entries(data.positions).map(([key, label]) => (
                  <label key={key} className="fleet-photo-input">
                    {previews[key] ? (
                      <img src={previews[key]} alt={label} />
                    ) : (
                      <Camera size={26} />
                    )}
                    <span>
                      {label}
                      {key === "note" ? " · opcional" : " *"}
                    </span>
                    <input
                      aria-label={`Foto ${label}`}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      capture="environment"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file)
                          setFiles((current) => ({ ...current, [key]: file }));
                      }}
                    />
                  </label>
                ))}
              </div>
            </>
          )}
          {!!car.open_issues?.length && (
            <section
              className="fleet-known-issues"
              aria-label="Problemas em acompanhamento"
            >
              <h3>Problemas em acompanhamento</h3>
              <ul>
                {car.open_issues.map((issue) => (
                  <li key={issue.id}>{issue.description}</li>
                ))}
              </ul>
              <p className="muted">
                Permanecem abertos até a resolução. A observação complementar é
                opcional.
              </p>
            </section>
          )}
          <Field label="Observação complementar (opcional)">
            <textarea
              maxLength={2000}
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
        </fieldset>
        <p role="status" className="muted">
          {progress}
        </p>
        <div className="form-footer">
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={onClose}
          >
            Fechar
          </button>
          <button className="button primary" disabled={busy}>
            {busy
              ? "Processando…"
              : locked.current
                ? "Confirmar novamente"
                : actionLabels[action]}
          </button>
        </div>
      </form>
    </Panel>
  );
}

function IssueCard({
  row,
  plate,
  canResolve,
  canEdit,
  onSaved,
  onOpenInspection,
  sourceBusy,
  onOpenOccurrence,
}: {
  row: IssueRow;
  plate?: string;
  canResolve: boolean;
  canEdit: boolean;
  onSaved: () => Promise<void>;
  onOpenInspection: () => Promise<void>;
  sourceBusy: boolean;
  onOpenOccurrence: (id: number) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <article
      className="fleet-issue"
      aria-label={`${row.vehicle_name} · Avaria #${row.id}`}
    >
      <button
        className="fleet-issue-row"
        type="button"
        aria-expanded={open}
        aria-controls={`fleet-issue-detail-${row.id}`}
        onClick={() => setOpen(!open)}
      >
        <span>
          <strong>{row.vehicle_name}</strong>
          <small>
            {plate} · #{row.id}
          </small>
        </span>
        <span className="fleet-row-description">{row.description}</span>
        <span className={`fleet-issue-badge fleet-issue-status-${row.state}`}>
          {states[row.state] || row.state}
        </span>
        <time dateTime={row.last_reported_at || row.created_at}>
          {dateTime(row.last_reported_at || row.created_at)}
        </time>
      </button>
      {open && (
        <div className="fleet-issue-detail" id={`fleet-issue-detail-${row.id}`}>
          <p className="fleet-issue-description">{row.description}</p>
          {row.item_label && (
            <p className="muted fleet-issue-item">
              Item do checklist: {row.item_label}
            </p>
          )}
          <dl className="fleet-issue-meta">
            <div>
              <dt>
                <UserRound size={14} aria-hidden="true" />
                Relatado por
              </dt>
              <dd>{row.actor}</dd>
            </div>
            <div>
              <dt>
                <Clock3 size={14} aria-hidden="true" />
                Registrado em
              </dt>
              <dd>
                {row.source ? (
                  <button
                    type="button"
                    className="fleet-source-link"
                    onClick={onOpenInspection}
                    disabled={sourceBusy}
                    aria-label={`Abrir check-in de origem da avaria #${row.id}`}
                    aria-busy={sourceBusy}
                    title="Ver checklist e fotos da inspeção de origem"
                  >
                    <time dateTime={row.created_at}>
                      {dateTime(row.created_at)}
                    </time>
                    {sourceBusy ? (
                      <RefreshCw size={14} aria-hidden="true" />
                    ) : (
                      <Camera size={14} aria-hidden="true" />
                    )}
                  </button>
                ) : (
                  <time dateTime={row.created_at}>
                    {dateTime(row.created_at)}
                  </time>
                )}
              </dd>
            </div>
            {!!row.occurrence_count && (
              <div>
                <dt>
                  <Clock3 size={14} />
                  Último relato · {row.occurrence_count}{" "}
                  {row.occurrence_count === 1 ? "registro" : "registros"}
                </dt>
                <dd>
                  <time dateTime={row.last_reported_at}>
                    {dateTime(row.last_reported_at!)}
                  </time>
                </dd>
              </div>
            )}
          </dl>
          {!!row.occurrence_count && (
            <IssueOccurrenceHistory
              row={row}
              onOpen={onOpenOccurrence}
              sourceBusy={sourceBusy}
            canEdit={canEdit}
            onSaved={onSaved}
            />
          )}
          {row.resolution && (
            <div className="fleet-issue-resolved">
              <CheckCircle2 size={17} aria-hidden="true" />
              <div>
                <strong>
                  Resolução{row.resolved_by ? ` · ${row.resolved_by}` : ""}
                </strong>
                <p>{row.resolution}</p>
                {row.resolved_at && <small>{dateTime(row.resolved_at)}</small>}
              </div>
            </div>
          )}
          {canResolve && row.state !== "resolved" && (
            <ResolveIssue row={row} onSaved={onSaved} />
          )}
          {canEdit && (
            <FleetIssueCorrection
              key={row.version}
              row={row}
              onSaved={onSaved}
            />
          )}
        </div>
      )}
    </article>
  );
}

type OccurrenceRow = {
  id: number;
  reported_at: string;
  actor: string;
  item_label: string;
  notes: string;
  notes_revision?: {
    notes: string;
    reason: string;
    actor: string;
    created_at: string;
  } | null;
  offline: boolean;
  has_evidence: boolean;
};
function IssueOccurrenceHistory({
  row,
  onOpen,
  sourceBusy,
  canEdit,
  onSaved,
}: {
  row: IssueRow;
  onOpen: (id: number) => Promise<void>;
  sourceBusy: boolean;
  canEdit: boolean;
  onSaved: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false),
    [page, setPage] = useState<{
      results: OccurrenceRow[];
      next: number | null;
    } | null>(null);
  const [offset, setOffset] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    let active = true;
    setBusy(true);
    setError("");
    api<{ results: OccurrenceRow[]; next: number | null }>(
      `/api/fleet/issues/${row.id}/occurrences/?offset=${offset}`,
    )
      .then((result) => {
        if (active) setPage(result);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [open, offset, row.id, row.version, row.occurrence_count]);
  return (
    <div className="fleet-occurrence-history">
      <button
        className="text-button"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "Recolher relatos" : "Ver histórico de relatos"}
      </button>
      {open && (
        <>
          <ErrorBox message={error} />
          {busy ? (
            <p role="status" className="muted">
              Carregando relatos…
            </p>
          ) : (
            <ol>
              {page?.results.map((r) => (
                <li key={r.id}>
                  <div className="fleet-occurrence-heading">
                    <strong>{r.item_label}</strong>
                    {r.has_evidence ? (
                      <button
                        type="button"
                        className="fleet-source-link"
                        disabled={sourceBusy}
                        onClick={() => void onOpen(r.id)}
                        aria-label={`Abrir inspeção do relato ${r.id}`}
                      >
                        <time dateTime={r.reported_at}>
                          {dateTime(r.reported_at)}
                        </time>
                        <Camera size={14} />
                      </button>
                    ) : (
                      <time dateTime={r.reported_at}>
                        {dateTime(r.reported_at)}
                      </time>
                    )}
                  </div>
                  <small>
                    {r.actor}
                    {r.offline ? " · Registrado no celular" : ""}
                  </small>
                  {r.notes?.trim() && <p>{r.notes}</p>}
                  {r.notes_revision && (
                    <section aria-label="Revisão da observação">
                      <strong>Observação revisada</strong>
                      <p>
                        {r.notes_revision.notes ||
                          "Observação removida na revisão"}
                      </p>
                      <small>
                        {r.notes_revision.actor} ·{" "}
                        {dateTime(r.notes_revision.created_at)} ·{" "}
                        {r.notes_revision.reason}
                      </small>
                    </section>
                  )}
                  {canEdit && (
                    <FleetObservationCorrection
                      key={`${r.id}-${row.version}`}
                      issue={row}
                      occurrence={r.id}
                      notes={r.notes_revision?.notes ?? r.notes}
                      onSaved={onSaved}
                    />
                  )}
                </li>
              ))}
            </ol>
          )}
          {(offset > 0 || page?.next != null) && (
            <div className="fleet-actions">
              <button
                type="button"
                className="button secondary"
                disabled={busy || offset === 0}
                onClick={() => setOffset(Math.max(0, offset - 50))}
              >
                Relatos anteriores
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={busy || page?.next == null}
                onClick={() => setOffset(page!.next!)}
              >
                Mais relatos
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function IssueForm({
  data,
  user,
  onSaved,
  initialOpen = false,
}: {
  initialOpen?: boolean;
  data: Overview;
  user: User;
  onSaved: () => Promise<void>;
}) {
  const [open, setOpen] = useState(initialOpen),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  if (!user.capabilities.fleet_use) return null;
  return (
    <section className="fleet-inline-form">
      <button
        type="button"
        className="button secondary"
        aria-expanded={open}
        aria-controls="fleet-issue-report"
        disabled={busy}
        onClick={() => setOpen(!open)}
      >
        <AlertTriangle size={16} />
        {open ? "Fechar relato" : "Relatar avaria"}
      </button>
      {open && (
        <form
          id="fleet-issue-report"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget,
              fields = new FormData(form);
            setBusy(true);
            setError("");
            try {
              await send("/api/fleet/issues/", {
                vehicle: Number(fields.get("vehicle")),
                description: fields.get("description"),
              });
              form.reset();
              setOpen(false);
              await onSaved();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <ErrorBox message={error} />
          <div className="fleet-form-grid">
            <Field label="Veículo">
              <select name="vehicle" required>
                {data.vehicles
                  .filter((v) => v.active)
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} · {v.plate}
                    </option>
                  ))}
              </select>
            </Field>
          </div>
          <Field label="Descrição da avaria">
            <textarea
              name="description"
              required
              minLength={5}
              maxLength={2000}
            />
          </Field>
          <button disabled={busy} className="button primary">
            Registrar avaria
          </button>
        </form>
      )}
    </section>
  );
}
function MaintenanceForm({
  data,
  user,
  onSaved,
  initialOpen = false,
}: {
  initialOpen?: boolean;
  data: Overview;
  user: User;
  onSaved: () => Promise<void>;
}) {
  const [open, setOpen] = useState(initialOpen),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <section className="fleet-inline-form">
      <button className="button secondary" onClick={() => setOpen(!open)}>
        <Wrench size={16} />
        {open ? "Fechar registro" : "Registrar manutenção"}
      </button>
      {open && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget,
              f = new FormData(form);
            setBusy(true);
            try {
              await send("/api/fleet/maintenance/", {
                vehicle: Number(f.get("vehicle")),
                kind: f.get("kind"),
                day: f.get("day"),
                odometer: Number(f.get("odometer")),
                description: f.get("description"),
                workshop: f.get("workshop"),
                ...(user.capabilities.fleet_costs
                  ? { cost: f.get("cost") || null }
                  : {}),
              });
              form.reset();
              setOpen(false);
              await onSaved();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <ErrorBox message={error} />
          <div className="fleet-form-grid">
            <Field label="Veículo">
              <select name="vehicle">
                {data.vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Tipo">
              <select name="kind">
                <option value="preventive">Preventiva</option>
                <option value="corrective">Corretiva</option>
                <option value="tires">Pneus</option>
                <option value="review">Revisão</option>
                <option value="other">Outros</option>
              </select>
            </Field>
            <Field label="Data">
              <input
                required
                type="date"
                name="day"
                defaultValue={data.day}
                max={data.day}
              />
            </Field>
            <Field label="Quilometragem">
              <input required type="number" min={0} name="odometer" />
            </Field>
            <Field label="Oficina">
              <input maxLength={200} name="workshop" />
            </Field>
            {user.capabilities.fleet_costs && (
              <Field label="Custo (R$)">
                <input type="number" min={0} step="0.01" name="cost" />
              </Field>
            )}
          </div>
          <Field label="Serviço realizado">
            <textarea
              required
              minLength={5}
              maxLength={2000}
              name="description"
            />
          </Field>
          <button className="button primary" disabled={busy}>
            Salvar manutenção
          </button>
        </form>
      )}
    </section>
  );
}
