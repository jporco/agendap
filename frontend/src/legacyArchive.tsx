import { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Search,
} from "lucide-react";
import { api, dateTime } from "./api";
import { Empty, ErrorBox, Field } from "./components";
import "./legacyArchive.css";
import { archiveDate, type ArchiveMeta } from "./legacyArchiveMeta";
type Order = {
  id: number;
  identifier: string;
  client_name: string;
  technician: string;
  scheduled_at: string;
  service: string;
  status: string;
  description: string;
  first_page: number;
  last_page: number;
  pdf_url: string;
  original_url: string;
  source_name: string;
};
type Results = { count: number; page: number; pages: number; results: Order[] };

export function LegacyArchive({ meta }: { meta: ArchiveMeta | null }) {
  const [filters, setFilters] = useState({
    start: "",
    end: "",
    technician: "",
    client: "",
    status: "",
    q: "",
  });
  const [active, setActive] = useState(filters);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Results | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    if (filters === active) return;
    const timer = setTimeout(() => {
      setPage(1);
      setActive(filters);
    }, 250);
    return () => clearTimeout(timer);
  }, [filters, active]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setData(null);
    api<Results>(
      `/api/legacy-orders/?${new URLSearchParams({ ...active, page: String(page) })}`,
      { signal: controller.signal },
    )
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [active, page]);
  const set = (key: keyof typeof filters, value: string) =>
    setFilters((old) => ({ ...old, [key]: value }));
  return (
    <section className="legacy-archive" aria-label="Arquivo do sistema antigo">
      <div className="legacy-summary">
        <h2>Arquivo Auvo</h2>
        <p>
          Documentos originais, somente para consulta. Não alteram os
          atendimentos nem os valores do sistema atual.
        </p>
        {meta && (
          <p className="form-note">
            {meta.total.toLocaleString("pt-BR")} O.S. · {meta.sources} PDFs
            originais · {meta.pages.toLocaleString("pt-BR")} páginas
            {meta.first && meta.last && (
              <>
                {" "}
                · Documentos de {archiveDate(meta.first)} a{" "}
                {archiveDate(meta.last)}
              </>
            )}
            {meta.current_first && (
              <>
                . Sistema atual: agendamentos a partir de{" "}
                {archiveDate(meta.current_first)}.
              </>
            )}
          </p>
        )}
      </div>
      <div className="report-filters legacy-filters">
        <Field label="De">
          <input
            type="date"
            value={filters.start}
            onChange={(e) => set("start", e.target.value)}
          />
        </Field>
        <Field label="Até">
          <input
            type="date"
            value={filters.end}
            onChange={(e) => set("end", e.target.value)}
          />
        </Field>
        <Field label="Técnico">
          <select
            value={filters.technician}
            onChange={(e) => set("technician", e.target.value)}
          >
            <option value="">Todos os técnicos</option>
            {meta?.technicians.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </Field>
        <Field label="Cliente">
          <input
            placeholder="Nome do cliente"
            maxLength={200}
            value={filters.client}
            onChange={(e) => set("client", e.target.value)}
          />
        </Field>
        <Field label="Status no documento">
          <select
            value={filters.status}
            onChange={(e) => set("status", e.target.value)}
          >
            <option value="">Todos os status</option>
            {meta?.statuses.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </Field>
        <Field label="Pesquisar">
          <input
            type="search"
            placeholder="Nº da O.S. ou palavras do documento"
            maxLength={200}
            value={filters.q}
            onChange={(e) => set("q", e.target.value)}
          />
        </Field>
        <div className="report-filter-actions">
          <button
            className="button secondary compact"
            onClick={() =>
              setFilters({
                start: "",
                end: "",
                technician: "",
                client: "",
                status: "",
                q: "",
              })
            }
          >
            Limpar
          </button>
        </div>
      </div>
      <ErrorBox message={error} />
      <div className="legacy-results-heading" aria-live="polite">
        <span>
          <Search size={14} />{" "}
          {loading
            ? "Pesquisando…"
            : data
              ? `${data.count.toLocaleString("pt-BR")} O.S. encontradas · mais recentes primeiro`
              : "Consulta indisponível"}
        </span>
        {data && data.pages > 1 && (
          <div className="legacy-pagination">
            <button
              className="icon-button"
              aria-label="Página anterior"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              <ChevronLeft size={17} />
            </button>
            <span>
              Página {page} de {data.pages}
            </span>
            <button
              className="icon-button"
              aria-label="Próxima página"
              disabled={page >= data.pages}
              onClick={() => setPage((p) => p + 1)}
            >
              <ChevronRight size={17} />
            </button>
          </div>
        )}
      </div>
      <section className="table-surface">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>O.S. / cliente</th>
                <th>Data / técnico</th>
                <th>Serviço / solicitação do cliente</th>
                <th>Documentos</th>
              </tr>
            </thead>
            <tbody>
              {data?.results.map((row) => (
                <tr key={row.id}>
                  <td>
                    <a
                      className="text-link"
                      href={row.pdf_url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      #{row.identifier} · {row.client_name}
                    </a>
                    <small>{row.status}</small>
                  </td>
                  <td>
                    <strong>{dateTime(row.scheduled_at)}</strong>
                    <small>{row.technician}</small>
                  </td>
                  <td>
                    <strong>{row.service}</strong>
                    <p className="legacy-description">
                      {row.description || "Sem orientação registrada."}
                    </p>
                  </td>
                  <td>
                    <div className="legacy-actions">
                      <a
                        className="button secondary compact"
                        href={row.pdf_url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink size={14} /> Abrir O.S.
                      </a>
                      <a
                        className="button secondary compact"
                        href={`${row.pdf_url}?download=1`}
                      >
                        <Download size={14} /> Baixar
                      </a>
                    </div>
                    <a
                      className="text-link legacy-original"
                      href={row.original_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={row.source_name}
                    >
                      Lote original · pág. {row.first_page}
                      {row.last_page !== row.first_page && `–${row.last_page}`}
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!loading && !error && !data?.results.length && (
          <Empty title="Nenhuma O.S. corresponde aos filtros" />
        )}
      </section>
    </section>
  );
}
