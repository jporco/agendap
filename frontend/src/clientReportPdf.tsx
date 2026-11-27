import { useEffect, useRef, useState, type FormEvent } from "react";
import { FileDown, Search, Check } from "lucide-react";
import { api, dateKey } from "./api";
import { Panel, Field, ErrorBox } from "./components";
import "./clientReportPdf.css";

type Choice = { id: number; name: string; code: string; address: string };
export function ClientReportPdf({
  start,
  end,
  onClose,
}: {
  start: string;
  end: string;
  onClose: () => void;
}) {
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const close = () => {
    request.current?.abort();
    onClose();
  };
  const [client, setClient] = useState<Choice | null>(null),
    [query, setQuery] = useState(""),
    [choices, setChoices] = useState<Choice[]>([]),
    [more, setMore] = useState(false),
    [searching, setSearching] = useState(false);
  const [mode, setMode] = useState("month"),
    [month, setMonth] = useState(start.slice(0, 7)),
    [from, setFrom] = useState(start),
    [to, setTo] = useState(end),
    [status, setStatus] = useState("all"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    if (query.trim().length < 2 || client) {
      setChoices([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = setTimeout(
      () =>
        api<{ results: Choice[]; more: boolean }>(
          `/api/reports/client-pdf/clients/?q=${encodeURIComponent(query.trim())}`,
          { signal: controller.signal },
        )
          .then((data) => {
            if (!controller.signal.aborted) {
              setChoices(data.results);
              setMore(data.more);
              setError("");
            }
          })
          .catch((e) => {
            if (!controller.signal.aborted) setError(e.message);
          })
          .finally(() => {
            if (!controller.signal.aborted) setSearching(false);
          }),
      250,
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [query, client]);
  async function download(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!client) {
      setError("Selecione um cliente da lista.");
      return;
    }
    let first = from,
      last = to;
    if (mode === "month") {
      if (!/^\d{4}-\d{2}$/.test(month)) {
        setError("Selecione o mês.");
        return;
      }
      first = month + "-01";
      const [year, m] = month.split("-").map(Number);
      last = dateKey(new Date(year, m, 0));
    }
    if (!first || !last || first > last) {
      setError("Confira o início e o fim do período.");
      return;
    }
    setBusy(true);
    setError("");
    const controller = new AbortController();
    request.current = controller;
    try {
      const response = await fetch(
        `/api/reports/client-pdf/?${new URLSearchParams({ client: String(client.id), start: first, end: last, status })}`,
        { credentials: "same-origin", signal: controller.signal },
      );
      if (!response.ok) {
        const value = await response.json().catch(() => null);
        throw new Error(
          value?.detail ||
            (Array.isArray(value)
              ? value.join(" ")
              : value && typeof value === "object"
                ? Object.values(value).flat().join(" ")
                : "Não foi possível gerar o PDF. Confira os filtros e tente novamente."),
        );
      }
      if (!response.headers.get("Content-Type")?.includes("application/pdf"))
        throw new Error(
          "O servidor não retornou um PDF válido. Tente novamente.",
        );
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download =
        response.headers
          .get("Content-Disposition")
          ?.match(/filename="([^"]+)"/)?.[1] ||
        `ordens-cliente-${client.id}-${first}-${last}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      if (request.current === controller) request.current = null;
      setBusy(false);
    }
  }
  return (
    <Panel
      title="PDF das O.S. por cliente"
      subtitle="Ordens do sistema atual, pela data agendada. A data final está incluída."
      onClose={close}
    >
      <form className="panel-body client-pdf-form" onSubmit={download}>
        <ErrorBox message={error} />
        <fieldset disabled={busy} className="client-pdf-fields">
          <Field label="Cliente / unidade">
            <span className="search-input">
              <Search size={16} />
              <input
                value={query}
                maxLength={120}
                autoComplete="off"
                placeholder="Buscar cliente por nome ou código…"
                onChange={(e) => {
                  setQuery(e.target.value);
                  setClient(null);
                }}
                required
              />
            </span>
          </Field>
          {searching && (
            <p className="muted" role="status">
              Buscando clientes…
            </p>
          )}
          {!client &&
            query.trim().length >= 2 &&
            !searching &&
            !choices.length && (
              <p className="muted">
                Nenhum cliente com O.S. disponível encontrado.
              </p>
            )}
          {!client && choices.length > 0 && (
            <div
              className="client-pdf-choices"
              aria-label="Clientes encontrados"
            >
              {choices.map((row) => (
                <button
                  type="button"
                  key={row.id}
                  onClick={() => {
                    setClient(row);
                    setQuery(row.name);
                    setChoices([]);
                  }}
                >
                  <strong>{row.name}</strong>
                  <small>
                    {row.code ? `Cód. ${row.code} · ` : ""}
                    {row.address || "Endereço não informado"}
                  </small>
                </button>
              ))}
              {more && (
                <p className="muted">
                  Há outros resultados. Refine o nome ou código.
                </p>
              )}
            </div>
          )}
          {client && (
            <p className="client-pdf-selected">
              <Check size={16} />
              <span>
                {client.name}
                <small>
                  {client.code ? `Cód. ${client.code} · ` : ""}
                  {client.address}
                </small>
              </span>
            </p>
          )}
          <Field label="Selecionar período">
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="month">Mês completo</option>
              <option value="range">Intervalo de datas</option>
            </select>
          </Field>
          {mode === "month" ? (
            <Field label="Mês">
              <input
                type="month"
                value={month}
                required
                onChange={(e) => setMonth(e.target.value)}
              />
            </Field>
          ) : (
            <div className="client-pdf-dates">
              <Field label="De">
                <input
                  type="date"
                  value={from}
                  required
                  onChange={(e) => setFrom(e.target.value)}
                />
              </Field>
              <Field label="Até (inclusive)">
                <input
                  type="date"
                  value={to}
                  required
                  min={from}
                  onChange={(e) => setTo(e.target.value)}
                />
              </Field>
            </div>
          )}
          <Field label="Situação das O.S.">
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="all">Todas as situações</option>
              <option value="completed">Somente concluídas</option>
            </select>
          </Field>
          <p className="form-note">
            Um único PDF com índice e ordens completas, incluindo fotos e
            assinaturas conforme a configuração de cada O.S. Não inclui notas
            internas nem localização. Limite: 200 O.S. por arquivo.
          </p>
        </fieldset>
        {busy && (
          <p role="status" className="form-note">
            Gerando o PDF com as ordens e evidências. Aguarde o download…
          </p>
        )}
        <div className="panel-actions">
          <button type="button" className="button secondary" onClick={close}>
            {busy ? "Cancelar geração" : "Fechar"}
          </button>
          <button className="button primary" disabled={busy || !client}>
            <FileDown size={17} />
            {busy ? "Gerando PDF…" : "Gerar e baixar PDF"}
          </button>
        </div>
      </form>
    </Panel>
  );
}
