import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { api, send } from "./api";
import type { Client } from "./types";
import { ErrorBox } from "./components";

type Result = {
  external_id: string;
  code: string;
  name: string;
  trade_name: string;
  address: string;
  city: string;
  state: string;
  document_hint: string;
  imported_id: number | null;
};
type SearchResponse = {
  results: Result[];
  total: number;
  page: number;
  pages: number;
};

export function ExternalClientSearch({
  onImported,
  multiple = false,
  onBatchDone,
}: {
  onImported: (client: Client) => Promise<void> | void;
  multiple?: boolean;
  onBatchDone?: () => Promise<void> | void;
}) {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [found, setFound] = useState<SearchResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState("");
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string[]>([]);

  async function importOne(externalId: string) {
    const client = await send<Client>("/api/store-clients/import/", {
      external_id: externalId,
    });
    await onImported(client);
  }

  useEffect(() => {
    api<{ configured: boolean }>("/api/store-clients/status/")
      .then((result) => setConfigured(result.configured))
      .catch((failure) => setError(failure.message));
  }, []);
  useEffect(() => {
    if (!configured || query.trim().length < 2) {
      setFound(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setBusy(true);
      setError("");
      try {
        const result = await send<SearchResponse>(
          "/api/store-clients/search/",
          {
            q: query.trim(),
            page,
          },
        );
        if (!cancelled) setFound(result);
      } catch (failure) {
        if (!cancelled) setError((failure as Error).message);
      } finally {
        if (!cancelled) setBusy(false);
      }
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [configured, query, page]);

  if (configured === false)
    return (
      <p className="muted">
        API indisponível no momento. Tente novamente mais tarde.
      </p>
    );
  return (
    <div className="store-search">
      <label className="field">
        <span>Buscar cliente na API por nome, CPF/CNPJ ou código</span>
        <span className="search-input">
          <Search size={16} />
          <input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
              setFound(null);
            }}
            placeholder="Digite ao menos 2 caracteres…"
            autoComplete="off"
          />
        </span>
      </label>
      <ErrorBox message={error} />
      {busy && <small className="muted">Consultando a API…</small>}
      {found && (
        <>
          <small className="muted">
            {found.total} resultados · página {found.page} de {found.pages || 1}
          </small>
          {multiple && (
            <div className="store-pagination">
              <button
                type="button"
                className="button secondary compact"
                onClick={() =>
                  setSelected((current) => [
                    ...new Set([
                      ...current,
                      ...found.results.map((row) => row.external_id),
                    ]),
                  ])
                }
              >
                Selecionar esta página
              </button>
              <button
                type="button"
                className="button primary compact"
                disabled={!selected.length || !!importing}
                onClick={async () => {
                  setImporting("batch");
                  setError("");
                  let succeeded = 0;
                  try {
                    for (const externalId of selected) {
                      await importOne(externalId);
                      succeeded++;
                    }
                    setSelected([]);
                    await onBatchDone?.();
                  } catch (failure) {
                    setError(
                      `${succeeded} importados. ${(failure as Error).message}`,
                    );
                    await onBatchDone?.();
                  } finally {
                    setImporting("");
                  }
                }}
              >
                Importar selecionados ({selected.length})
              </button>
            </div>
          )}
          <div className="store-results">
            {found.results.map((row) =>
              multiple ? (
                <label className="store-result-row" key={row.external_id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(row.external_id)}
                    disabled={!!importing}
                    onChange={(event) =>
                      setSelected((current) =>
                        event.target.checked
                          ? [...new Set([...current, row.external_id])]
                          : current.filter((id) => id !== row.external_id),
                      )
                    }
                  />
                  <span>
                    <strong>{row.name}</strong>
                    {row.trade_name && row.trade_name !== row.name && (
                      <small>{row.trade_name}</small>
                    )}
                  </span>
                  <small>{row.address || "Endereço não informado"}</small>
                  <small>
                    {row.city}
                    {row.state && `/${row.state}`} · cód. {row.code}{" "}
                    {row.document_hint}
                  </small>
                </label>
              ) : (
                <button
                  type="button"
                  key={row.external_id}
                  disabled={!!importing}
                  onClick={async () => {
                    setImporting(row.external_id);
                    setError("");
                    try {
                      await importOne(row.external_id);
                    } catch (failure) {
                      setError((failure as Error).message);
                    } finally {
                      setImporting("");
                    }
                  }}
                >
                  <span>
                    <strong>{row.name}</strong>
                    {row.trade_name && row.trade_name !== row.name && (
                      <small>{row.trade_name}</small>
                    )}
                  </span>
                  <small>{row.address || "Endereço não informado"}</small>
                  <small>
                    {row.city}
                    {row.state && `/${row.state}`} · cód. {row.code}{" "}
                    {row.document_hint}
                  </small>
                  <em>
                    {importing === row.external_id
                      ? "Atualizando…"
                      : row.imported_id
                        ? "Atualizar"
                        : "Usar cliente"}
                  </em>
                </button>
              ),
            )}
            {!found.results.length && (
              <span className="muted">Nenhum cliente encontrado.</span>
            )}
          </div>
          {found.pages > 1 && (
            <div className="store-pagination">
              <button
                type="button"
                className="button secondary compact"
                disabled={page <= 1 || busy}
                onClick={() => setPage(page - 1)}
              >
                Anterior
              </button>
              <button
                type="button"
                className="button secondary compact"
                disabled={page >= found.pages || busy}
                onClick={() => setPage(page + 1)}
              >
                Próxima
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function ClientMatchBadge({ client }: { client: Client }) {
  const labels = {
    disabled: "Verificação da API desativada",
    equal: "Ponto Net: dados conferem na última sincronização",
    different: "Ponto Net: dados locais diferentes da origem",
    unlinked: "Sem vínculo confirmado com o Ponto Net",
  };
  return (
    <span
      className={`client-match client-match--${client.match_status}`}
      title={labels[client.match_status]}
      aria-label={labels[client.match_status]}
    />
  );
}

export function LocalClientSearch({
  onSelect,
}: {
  onSelect: (client: Client) => void;
}) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{
    results: Client[];
    total: number;
  } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (query.trim().length < 2) {
      setFound(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const result = await send<{ results: Client[]; total: number }>(
          "/api/clients/search/",
          { q: query.trim(), page: 1 },
        );
        if (!cancelled) {
          setFound(result);
          setError("");
        }
      } catch (failure) {
        if (!cancelled) setError((failure as Error).message);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);
  return (
    <div className="store-search">
      <label className="field">
        <span>Buscar entre clientes da agenda</span>
        <span className="search-input">
          <Search size={16} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Nome ou CPF/CNPJ…"
            autoComplete="off"
          />
        </span>
      </label>
      <ErrorBox message={error} />
      {found && (
        <>
          <small className="muted">{found.total} encontrados</small>
          <div className="store-results">
            {found.results.map((client) => (
              <button
                type="button"
                key={client.id}
                onClick={() => {
                  onSelect(client);
                  setQuery("");
                  setFound(null);
                }}
              >
                <span>
                  <ClientMatchBadge client={client} />{" "}
                  <strong>{client.data.name}</strong>
                </span>
                <small>
                  {client.code ? `Cód. ${client.code} · ` : ""}
                  {client.data.document || "Sem documento"} ·{" "}
                  {client.data.address || "Sem endereço"}
                </small>
                <em>Selecionar</em>
              </button>
            ))}
            {!found.results.length && (
              <span className="muted">
                Nenhum cliente local encontrado. Use a busca na API.
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
