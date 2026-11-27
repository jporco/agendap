import { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { searchText as foldSearch } from "./searchText";
import {
  AuditDetails,
  actionNames,
  actionLabel,
  entityNames,
} from "./auditHistory";
import { api, money, dateKey, dateTime } from "./api";
import { Empty, ErrorBox, Field } from "./components";
import type { Boot } from "./types";

type ReportRow = {
  technician_id: number;
  activity?: {
    count: number;
    changes: { kind: string; actor_name: string; at: string; note?: string }[];
  } | null;
  creator_name?: string;
  identifier?: string;
  id: number;
  client: string;
  technician: string;
  service: string;
  status: string;
  price: string;
  delay_minutes: number;
  internal_notes: string;
};

export function AuditPanel({ directory }: { directory: Boot["directory"] }) {
  const now = new Date();
  const [start, setStart] = useState(
    dateKey(new Date(now.getFullYear(), now.getMonth(), 1)),
  );
  const [end, setEnd] = useState(
    dateKey(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
  );
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [error, setError] = useState("");
  const [audit, setAudit] = useState<any[]>([]);
  const [tech, setTech] = useState("");
  const [client, setClient] = useState("");
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState({ client: "", query: "" });
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditMore, setAuditMore] = useState(false);
  const [revision, setRevision] = useState(0);
  const auditController = useRef<AbortController | null>(null);

  useEffect(() => {
    const timer = setTimeout(
      () => setSearch({ client: client.trim(), query: query.trim() }),
      250,
    );
    return () => clearTimeout(timer);
  }, [client, query]);

  const until = new Date(end + "T12:00:00");
  until.setDate(until.getDate() + 1);
  const auditParams = new URLSearchParams({
    start,
    end: dateKey(until),
    technician: tech,
    client: search.client,
    status,
    q: search.query,
  });
  if (search.query)
    auditParams.set(
      "actions",
      Object.keys(actionNames)
        .filter((k) =>
          foldSearch(actionNames[k]).includes(foldSearch(search.query)),
        )
        .join(","),
    );
  const auditUrl = `/api/audit/?${auditParams}`;

  useEffect(() => {
    const controller = new AbortController();
    setRows([]);
    if (start > end) {
      setError("A data inicial deve ser anterior ou igual à data final.");
      return;
    }
    void (async () => {
      try {
        const untilDay = new Date(end + "T12:00:00");
        untilDay.setDate(untilDay.getDate() + 1);
        const result = await api<{ rows: ReportRow[] }>(
          `/api/reports/?start=${start}&end=${dateKey(untilDay)}`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setRows(result.rows || []);
      } catch {
        if (!controller.signal.aborted) setRows([]);
      }
    })();
    return () => controller.abort();
  }, [start, end, revision]);

  useEffect(() => {
    setAudit([]);
    setAuditMore(false);
    setAuditLoading(false);
    if (start > end) return;
    const controller = new AbortController();
    auditController.current = controller;
    setAuditLoading(true);
    api<any[]>(auditUrl, { signal: controller.signal })
      .then((items) => {
        setAudit(items);
        setAuditMore(items.length === 200);
        setError("");
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setAuditLoading(false);
      });
    return () => controller.abort();
  }, [auditUrl, revision, start, end]);

  const filtered = rows.filter(
    (r) =>
      (!tech || String(r.technician_id) === tech) &&
      (!status || status === "deleted" || r.status === status) &&
      (!search.client ||
        foldSearch(r.client).includes(foldSearch(search.client))) &&
      (!search.query ||
        foldSearch(
          [
            r.identifier,
            r.client,
            r.technician,
            r.service,
            r.creator_name,
            r.internal_notes,
            ...(r.activity?.changes.map(
              (e) => `${actionLabel(e.kind)} ${e.actor_name} ${e.note || ""}`,
            ) || []),
          ].join(" "),
        ).includes(foldSearch(search.query).replace(/^#/, ""))),
  );
  const done = filtered.filter((r) => r.status === "completed");
  const total = done.reduce((sum, r) => sum + Number(r.price), 0);
  const planned = filtered
    .filter((r) => r.status !== "cancelled")
    .reduce((sum, r) => sum + Number(r.price), 0);

  return (
    <div className="settings-tab-panel audit-panel">
      <div className="report-filters">
        <Field label="De">
          <input
            type="date"
            value={start}
            onChange={(e) => e.target.value && setStart(e.target.value)}
          />
        </Field>
        <Field label="Até">
          <input
            type="date"
            value={end}
            onChange={(e) => e.target.value && setEnd(e.target.value)}
          />
        </Field>
        <Field label="Técnico">
          <select value={tech} onChange={(e) => setTech(e.target.value)}>
            <option value="">Todos os técnicos</option>
            {[
              ...new Map([
                ...directory
                  .filter((t) => t.is_technician)
                  .map((t) => [t.id, t.name] as const),
                ...filtered.map((r) => [r.technician_id, r.technician] as const),
              ]).entries(),
            ]
              .sort((a, b) => a[1].localeCompare(b[1], "pt-BR"))
              .map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Cliente">
          <input
            value={client}
            maxLength={200}
            placeholder="Nome do cliente"
            onChange={(e) => setClient(e.target.value)}
          />
        </Field>
        <Field label="Status">
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Todos os status</option>
            {Object.entries({
              scheduled: "Agendado",
              traveling: "Em deslocamento",
              working: "Em atendimento",
              paused: "Pausado",
              completed: "Concluído",
              cancelled: "Cancelado",
              deleted: "Excluído",
            }).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Pesquisar">
          <input
            type="search"
            value={query}
            maxLength={200}
            placeholder="O.S., cliente, usuário ou ação"
            onChange={(e) => setQuery(e.target.value)}
          />
        </Field>
        <div className="report-filter-actions">
          <button
            type="button"
            className="button secondary compact"
            onClick={() => {
              setTech("");
              setClient("");
              setStatus("");
              setQuery("");
              setSearch({ client: "", query: "" });
            }}
          >
            Limpar
          </button>
          <button
            type="button"
            className="button secondary compact"
            onClick={() => setRevision((v) => v + 1)}
          >
            <RotateCcw size={14} /> Atualizar
          </button>
        </div>
      </div>
      <p className="form-note">
        Mais recentes primeiro. Datas: momento da alteração. Status: situação
        atual do atendimento.
      </p>
      <ErrorBox message={error} />
      <div className="metrics report-metrics">
        <div>
          <span>Atendimentos</span>
          <strong>{filtered.length}</strong>
          <small>{done.length} concluídos</small>
        </div>
        <div>
          <span>Valor executado</span>
          <strong>{money(total)}</strong>
          <small>Atendimentos concluídos</small>
        </div>
        <div>
          <span>Valor previsto</span>
          <strong>{money(planned)}</strong>
          <small>Exclui cancelamentos</small>
        </div>
        <div>
          <span>Com atraso</span>
          <strong>{filtered.filter((r) => r.delay_minutes > 0).length}</strong>
          <small>Início posterior ao agendado</small>
        </div>
      </div>
      <section className="table-surface">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Horário</th>
                <th>Usuário</th>
                <th>Ação</th>
                <th>Registro</th>
                <th>Detalhes</th>
              </tr>
            </thead>
            <tbody>
              {audit.map((a) => (
                <tr key={a.id}>
                  <td>{dateTime(a.at)}</td>
                  <td>{a.actor}</td>
                  <td>{actionLabel(a.action)}</td>
                  <td>
                    {a.appointment_identifier
                      ? `${entityNames[a.entity] || "Atendimento"} #${a.appointment_identifier}`
                      : `${entityNames[a.entity] || "Registro"} #${a.entity_id}`}
                    {(a.context?.client_name || a.context?.record_name) && (
                      <small>
                        {a.context.client_name || a.context.record_name}
                      </small>
                    )}
                    {a.context?.technician_name && (
                      <small>
                        {a.context.technician_name}
                        {a.context.starts_at &&
                          ` · ${dateTime(a.context.starts_at)}`}
                      </small>
                    )}
                  </td>
                  <td>
                    {Object.keys(a.details || {}).length ? (
                      <details>
                        <summary>Ver alteração</summary>
                        <AuditDetails details={a.details} />
                      </details>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            {auditMore && (
              <tfoot>
                <tr>
                  <td colSpan={5}>
                    <button
                      type="button"
                      className="button secondary compact"
                      disabled={auditLoading}
                      onClick={() => {
                        const signal = auditController.current?.signal;
                        setAuditLoading(true);
                        void api<any[]>(`${auditUrl}&offset=${audit.length}`, {
                          signal,
                        })
                          .then((more) => {
                            if (signal?.aborted) return;
                            setAuditMore(more.length === 200);
                            setAudit((current) => [...current, ...more]);
                          })
                          .catch((e) => {
                            if (!signal?.aborted) setError(e.message);
                          })
                          .finally(() => {
                            if (!signal?.aborted) setAuditLoading(false);
                          });
                      }}
                    >
                      Carregar mais alterações
                    </button>
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {!audit.length && (
          <Empty
            title={
              auditLoading
                ? "Carregando auditoria…"
                : "Nenhuma alteração corresponde aos filtros"
            }
          />
        )}
      </section>
    </div>
  );
}
