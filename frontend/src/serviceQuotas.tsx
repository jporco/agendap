import { searchText } from "./searchText";
import { useEffect, useRef, useState } from "react";
import { Search, Users } from "lucide-react";
import { api, send, money } from "./api";
import { ErrorBox, Field } from "./components";
import type { Client } from "./types";
import "./serviceQuotas.css";

type QuotaService = {
  id: number;
  name: string;
  limit: number;
  period: string;
  excess_price: string;
  clients: {
    id: number;
    name: string;
    realized: number;
    scheduled: number;
    balance: number;
    realized_excess: number;
    excess_billed: string;
  }[];
};
export function ServiceQuotas({
  clients,
  editable,
  onChange,
}: {
  clients: Client[];
  editable: boolean;
  onChange: () => Promise<void>;
}) {
  const [rows, setRows] = useState<QuotaService[]>([]),
    [error, setError] = useState("");
  const [query, setQuery] = useState(""),
    [searching, setSearching] = useState(false);
  const [month, setMonth] = useState(
    new Date().toLocaleDateString("sv-SE").slice(0, 7),
  );
  const [editing, setEditing] = useState<QuotaService | null>(null),
    [selected, setSelected] = useState<number[]>([]);
  const [clientQuery, setClientQuery] = useState(""),
    [busy, setBusy] = useState(false),
    [next, setNext] = useState<number | null>(null);
  const generation = useRef(0);
  async function load(offset = 0) {
    const version = ++generation.current;
    const result = await api<{ results: QuotaService[]; next: number | null }>(
      `/api/service-quotas/?month=${month}&q=${encodeURIComponent(query)}&offset=${offset}`,
    );
    if (version !== generation.current) return;
    setRows(
      offset ? (current) => [...current, ...result.results] : result.results,
    );
    setNext(result.next);
  }
  useEffect(() => {
    let alive = true;
    generation.current++;
    const timer = setTimeout(() => {
      if (alive)
        load().catch((f) => {
          if (alive) setError(f.message);
        });
    }, 200);
    return () => {
      alive = false;
      generation.current++;
      clearTimeout(timer);
    };
  }, [month, query]);
  const people = clients.filter(
    (client) =>
      client.active &&
      searchText(String(client.data.name)).includes(searchText(clientQuery)),
  );
  return (
    <section className="service-quotas">
      <div className="quota-toolbar">
        <Field label="Período">
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          />
        </Field>
        <button
          type="button"
          className="icon-button"
          aria-label="Pesquisar serviços e clientes com cota"
          aria-expanded={searching}
          onClick={() => setSearching(!searching)}
        >
          <Search size={18} />
        </button>
        {searching && (
          <input
            autoFocus
            aria-label="Pesquisar cotas"
            placeholder="Serviço ou cliente…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
      </div>
      <ErrorBox message={error} />
      {!rows.length && (
        <p className="muted">
          Nenhum serviço com cota. Cadastre um serviço com cobrança por
          quantidade em Serviços.
        </p>
      )}
      {rows.map((service) => (
        <section className="quota-service" key={service.id}>
          <header>
            <div>
              <strong>{service.name}</strong>
              <small>
                {service.limit} por {service.period === "year" ? "ano" : "mês"}{" "}
                · excedente {money(service.excess_price)}
              </small>
            </div>
            {editable && (
              <button
                type="button"
                className="button secondary compact"
                onClick={() => {
                  setEditing(service);
                  setSelected(service.clients.map((c) => c.id));
                  setClientQuery("");
                }}
              >
                <Users size={15} />
                Clientes vinculados
              </button>
            )}
          </header>
          {editing?.id === service.id ? (
            <div className="quota-assignment">
              <div className="quota-toolbar">
                <input
                  aria-label="Filtrar clientes para vincular"
                  placeholder="Pesquisar cliente…"
                  value={clientQuery}
                  onChange={(e) => setClientQuery(e.target.value)}
                />
                <button
                  type="button"
                  className="button secondary compact"
                  onClick={() =>
                    setSelected((current) => [
                      ...new Set([...current, ...people.map((c) => c.id)]),
                    ])
                  }
                >
                  Marcar exibidos
                </button>
                <button
                  type="button"
                  className="button secondary compact"
                  onClick={() =>
                    setSelected((current) =>
                      current.filter((id) => !people.some((c) => c.id === id)),
                    )
                  }
                >
                  Desmarcar exibidos
                </button>
              </div>
              <div className="quota-client-choices">
                {people.map((client) => (
                  <label key={client.id}>
                    <input
                      type="checkbox"
                      checked={selected.includes(client.id)}
                      onChange={(e) =>
                        setSelected((current) =>
                          e.target.checked
                            ? [...current, client.id]
                            : current.filter((id) => id !== client.id),
                        )
                      }
                    />
                    {client.data.name}
                  </label>
                ))}
              </div>
              <div className="dialog-actions">
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={() => setEditing(null)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="button primary"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setError("");
                    try {
                      await send("/api/service-quotas/", {
                        service: service.id,
                        clients: selected,
                        expected_clients: service.clients.map((c) => c.id),
                      });
                      await onChange();
                      await load();
                      setEditing(null);
                    } catch (f) {
                      setError((f as Error).message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Salvar vínculos
                </button>
              </div>
            </div>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Cliente</th>
                    <th>Realizados</th>
                    <th>Agendados</th>
                    <th>Saldo</th>
                    <th>Excedentes</th>
                    <th>Cobrado excedente</th>
                  </tr>
                </thead>
                <tbody>
                  {service.clients.map((client) => (
                    <tr key={client.id}>
                      <td>{client.name}</td>
                      <td>{client.realized}</td>
                      <td>{client.scheduled}</td>
                      <td>{client.balance}</td>
                      <td>{client.realized_excess}</td>
                      <td>{money(client.excess_billed)}</td>
                    </tr>
                  ))}
                  {!service.clients.length && (
                    <tr>
                      <td colSpan={6}>Nenhum cliente vinculado.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
      {next !== null && (
        <button
          type="button"
          className="button secondary"
          onClick={() => load(next).catch((f) => setError(f.message))}
        >
          Carregar mais serviços
        </button>
      )}
    </section>
  );
}

export type QuotaInfo = {
  position: number;
  limit: number;
  period: string;
  color: string;
  realized: number;
  scheduled: number;
  balance: number;
  excess: boolean;
  excess_price: string;
};
export function QuotaBadge({ quota }: { quota?: QuotaInfo | null }) {
  if (!quota) return null;
  const title = `${quota.position}º atendimento de ${quota.limit} por ${quota.period === "year" ? "ano" : "mês"} · ${quota.realized} realizados · ${quota.scheduled} agendados · ${quota.balance} disponíveis${quota.excess ? ` · excedente ${money(quota.excess_price)}` : ""}`;
  return (
    <span
      className={`quota-badge quota-${quota.color}`}
      title={title}
      aria-label={title}
    >
      {quota.position}
    </span>
  );
}
