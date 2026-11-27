import { useEffect, useRef, useState } from "react";
import { AUTH_EXPIRED, api, dateKey, dateTime, money, statusLabels } from "../api";
import { ErrorBox, Field } from "../components";
import { defaultSelections, parameters, type Filters } from "./filters";
import { ClientFilter } from "./ClientFilter";
import { MultiFilter } from "./MultiFilter";
import "./reports.css";

type Preview = {
  summary: {
    total: number;
    clients: number;
    services: number;
    technicians: number;
    vehicles: number;
    statuses: Record<string, number>;
    quotas?: {
      client_id: number;
      service_id: number;
      client_name: string;
      service_name: string;
      period_start: string; period?: string;
      limit: number;
      realized: number;
      scheduled: number;
      balance: number;
      realized_excess: number;
      excess_billed: string;
    }[];
  };
  count: number;
  page: number;
  pages: number;
  internal_csv: boolean;
  results: {
    id: number;
    identifier: string;
    starts_at: string;
    client: string;
    status: string;
    request: string;
    resolution: string;
    recipient_name: string;
    excluded: boolean;
  }[];
};
export default function ReportsPage({ authorized }: { authorized: boolean }) {
  // Unmount on revocation so data, selections and in-flight responses are discarded.
  return authorized ? <ReportGenerator /> : null;
}
function ReportGenerator() {
  const now = new Date();
  const [filters, setFilters] = useState<Filters>(() => ({
    start: dateKey(new Date(now.getFullYear(), now.getMonth(), 1)),
    end: dateKey(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
    status: "completed",
    mode: "simplified",
    selections: defaultSelections(),
    excludedOrders: [],
  }));
  const [page, setPage] = useState(1),
    [data, setData] = useState<Preview | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false);
  const downloadRequest = useRef<AbortController | null>(null);
  const currentQuery = parameters(filters, page).toString();
  const [loadedQuery, setLoadedQuery] = useState("");
  const valid =
    !!filters.start && !!filters.end && filters.start <= filters.end;
  const ready =
    valid &&
    !!data?.summary.total &&
    loadedQuery === currentQuery &&
    !loading &&
    !busy;
  useEffect(() => () => downloadRequest.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError("");
    setLoading(valid);
    if (!valid) return;
    const timer = setTimeout(() => {
      api<Preview>(`/api/reporting/preview/?${currentQuery}`, {
        signal: controller.signal,
      })
        .then((result) => {
          if (!controller.signal.aborted) {
            setData(result);
            setLoadedQuery(currentQuery);
          }
        })
        .catch((e) => {
          if (!controller.signal.aborted) setError(e.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [currentQuery, valid]);
  const change = (next: Filters) => {
    setFilters(next);
    setPage(1);
  };
  async function download(kind: "pdf" | "client-pdf" | "csv") {
    if (!ready) return;
    const controller = new AbortController();
    downloadRequest.current = controller;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        `/api/reporting/${kind}/?${parameters(filters)}`,
        { credentials: "same-origin", signal: controller.signal },
      );
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        if (
          response.status === 401 ||
          result?.code === "authentication_required"
        )
          window.dispatchEvent(new Event(AUTH_EXPIRED));
        if (response.status === 403) setData(null);
        throw new Error(
          result?.detail ||
            (result
              ? Object.values(result).flat().join(" ")
              : "Não foi possível exportar. Confira os filtros."),
        );
      }
      const type = kind === "csv" ? "text/csv" : "application/pdf";
      if (!response.headers.get("Content-Type")?.includes(type))
        throw new Error("O servidor retornou um formato de arquivo inválido.");
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob),
        link = document.createElement("a");
      link.href = url;
      link.download =
        response.headers
          .get("Content-Disposition")
          ?.match(/filename="([^"]+)"/)?.[1] ||
        `relatorio.${kind === "csv" ? "csv" : "pdf"}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false);
        downloadRequest.current = null;
      }
    }
  }
  const singleClient =
    !filters.selections.clients.all &&
    filters.selections.clients.ids.length === 1;
  return (
    <section className="reports-page" aria-label="Relatórios">
      <header>
        <span className="eyebrow">GESTÃO E RESULTADOS</span>
        <h1>Relatórios</h1>
        <p className="muted">
          Atendimentos do sistema atual, pela data agendada. A data final está
          incluída.
        </p>
      </header>
      <form onSubmit={(event) => event.preventDefault()}>
        <fieldset disabled={busy} className="reports-fields">
          <div className="reports-dates">
            <Field label="De">
              <input
                type="date"
                required
                value={filters.start}
                onChange={(e) => change({ ...filters, start: e.target.value })}
              />
            </Field>
            <Field label="Até (inclusive)">
              <input
                type="date"
                required
                min={filters.start}
                value={filters.end}
                onChange={(e) => change({ ...filters, end: e.target.value })}
              />
            </Field>
            <Field label="Situação">
              <select
                aria-label="Situação"
                value={filters.status}
                onChange={(e) => change({ ...filters, status: e.target.value })}
              >
                <option value="all">Todas</option>
                {[
                  "scheduled",
                  "traveling",
                  "working",
                  "paused",
                  "completed",
                  "cancelled",
                ].map((status) => (
                  <option key={status} value={status}>
                    {statusLabels[status]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Cotas">
              <select
                value={filters.quota || "all"}
                onChange={(e) =>
                  change({
                    ...filters,
                    quota: e.target.value as Filters["quota"],
                  })
                }
              >
                <option value="all">Todos os atendimentos</option>
                <option value="with">Somente com cota</option>
                <option value="without">Sem cota</option>
              </select>
            </Field>
            <Field label="Modelo">
              <select
                aria-label="Modelo"
                value={filters.mode}
                onChange={(e) =>
                  change({
                    ...filters,
                    mode: e.target.value as Filters["mode"],
                  })
                }
              >
                <option value="simplified">Simplificado</option>
                <option value="complete">Completo</option>
              </select>
            </Field>
          </div>
          <div className="reports-dimensions">
            {(
              [
                ["services", "Serviços"],
                ["technicians", "Técnicos"],
                ["vehicles", "Carros"],
              ] as const
            ).map(([dimension, label]) => (
              <MultiFilter
                key={dimension}
                dimension={dimension}
                label={label}
                start={filters.start}
                end={filters.end}
                status={filters.status}
                value={filters.selections[dimension]}
                onChange={(value) =>
                  change({
                    ...filters,
                    selections: {
                      ...filters.selections,
                      [dimension]: value,
                    },
                  })
                }
              />
            ))}
            <ClientFilter
              start={filters.start}
              end={filters.end}
              status={filters.status}
              value={filters.selections.clients}
              onChange={(value) =>
                change({
                  ...filters,
                  selections: { ...filters.selections, clients: value },
                })
              }
            />
          </div>
        </fieldset>
        <p className="form-note">
          {filters.mode === "simplified"
            ? "Cliente, solicitação, serviço realizado e nome do recebedor, conforme as seções permitidas da O.S.; sem imagens, assinatura, fotos ou anexos. Limite: 2.000 O.S. por PDF."
            : "O.S. completas na versão do cliente, com fotos e assinatura conforme as seções permitidas. Não inclui localização nem notas internas. Limite: 200 O.S., 1.000 páginas e 32 MB por PDF."}
        </p>
        {!valid && <p role="alert">Confira as datas inicial e final.</p>}
        <ErrorBox message={error} />
        <div className="reports-actions">
          <button
            type="button"
            className="button primary"
            disabled={!ready}
            onClick={() => download("pdf")}
          >
            Gerar PDF
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={!ready || !singleClient}
            onClick={() => download("client-pdf")}
          >
            PDF por cliente
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={
              !ready || (filters.mode === "complete" && !data?.internal_csv)
            }
            onClick={() => download("csv")}
          >
            Exportar CSV{filters.mode === "complete" ? " interno" : ""}
          </button>
          {busy && (
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                downloadRequest.current?.abort();
                downloadRequest.current = null;
                setBusy(false);
              }}
            >
              Cancelar geração
            </button>
          )}
        </div>
        <p className="form-note">
          Serviços e técnicos começam vazios (nenhum); carros começam com
          todos. Marque o que quiser ou use Selecionar todos. Clientes: sem
          botão = todos do período; para PDF por cliente, escolha exatamente
          uma unidade. CSV completo exige também consulta de O.S. internas.
        </p>
      </form>
      <div aria-live="polite">
        {loading ? (
          <p>Atualizando seleção…</p>
        ) : busy ? (
          <p>Gerando arquivo…</p>
        ) : null}
      </div>
      {data && loadedQuery === currentQuery && (
        <>
          <dl className="reports-counts" aria-label="Resumo de toda a seleção">
            {[
              ["O.S.", data.summary.total],
              ["Clientes", data.summary.clients],
              ["Serviços", data.summary.services],
              ["Técnicos responsáveis", data.summary.technicians],
              ["Carros agendados", data.summary.vehicles],
            ].map(([label, count]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{count}</dd>
              </div>
            ))}
          </dl>
          <p className="reports-statuses">
            {Object.entries(data.summary.statuses)
              .map(([key, count]) => `${statusLabels[key] || key}: ${count}`)
              .join(" · ")}
          </p>
          {!!data.summary.quotas?.length && (
            <section>
              <h2>Cotas na seleção</h2>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Cliente / serviço / período</th>
                      <th>Limite</th>
                      <th>Realizados</th>
                      <th>Agendados</th>
                      <th>Saldo</th>
                      <th>Excedentes</th>
                      <th>Cobrado excedente</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.summary.quotas.map((row) => (
                      <tr
                        key={`${row.client_id}-${row.service_id}-${row.period_start}`}
                      >
                        <td>
                          {row.client_name}
                          <small>
                            {row.service_name} · {row.period === "year" ? row.period_start.slice(0,4) : `${row.period_start.slice(5,7)}/${row.period_start.slice(0,4)}`}
                          </small>
                        </td>
                        <td>{row.limit}</td>
                        <td>{row.realized}</td>
                        <td>{row.scheduled}</td>
                        <td>{row.balance}</td>
                        <td>{row.realized_excess}</td>
                        <td>{money(row.excess_billed)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          <div className="reports-preview-heading">
            <h2>Prévia das O.S.</h2>
            <button
              className="button secondary"
              disabled={busy || !filters.excludedOrders.length}
              onClick={() => change({ ...filters, excludedOrders: [] })}
            >
              Restaurar O.S. excluídas ({filters.excludedOrders.length})
            </button>
          </div>
          <p className="form-note">
            Desmarque uma O.S. para não a gerar. A exclusão vale somente para
            este relatório e permanece ao trocar de página.
          </p>
          <ul className="reports-orders">
            {data.results.map((row) => (
              <li key={row.id} className={row.excluded ? "is-excluded" : ""}>
                <label className="reports-order-title">
                  <input
                    type="checkbox"
                    aria-label={`Incluir O.S. ${row.identifier}`}
                    checked={!row.excluded}
                    disabled={busy}
                    onChange={() => {
                      setFilters({
                        ...filters,
                        excludedOrders: row.excluded
                          ? filters.excludedOrders.filter((id) => id !== row.id)
                          : [...filters.excludedOrders, row.id],
                      });
                    }}
                  />
                  <strong>
                    #{row.identifier} · {row.client || "Cliente oculto"}
                  </strong>
                  <span>
                    {dateTime(row.starts_at)} · {statusLabels[row.status]}
                  </span>
                </label>
                <dl>
                  <div>
                    <dt>Solicitação do cliente</dt>
                    <dd>{row.request || "—"}</dd>
                  </div>
                  <div>
                    <dt>Serviço realizado</dt>
                    <dd>{row.resolution || "—"}</dd>
                  </div>
                  <div>
                    <dt>Nome do recebedor</dt>
                    <dd>{row.recipient_name || "—"}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
          {!data.count && <p>Nenhuma O.S. disponível para esses filtros.</p>}
          <div className="reports-pagination">
            <button
              className="button secondary"
              disabled={busy || page <= 1}
              onClick={() => setPage(page - 1)}
            >
              Anterior
            </button>
            <span>
              Página {data.page} de {data.pages} · {data.count} O.S. antes das
              exclusões individuais
            </span>
            <button
              className="button secondary"
              disabled={busy || page >= data.pages}
              onClick={() => setPage(page + 1)}
            >
              Próxima
            </button>
          </div>
        </>
      )}
    </section>
  );
}
