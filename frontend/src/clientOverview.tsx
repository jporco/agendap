import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Mail, X } from "lucide-react";
import { api, dateTime, send } from "./api";
import { ErrorBox } from "./components";
import { actionLabel } from "./auditHistory";
import { AddressLink, PhoneLink } from "./contactLinks";
import { phoneActions } from "./placeLinks";
import type { ClientAddress } from "./types";
import "./clientOverview.css";

type EmailChange = {
  id: number;
  client: number;
  client_name: string;
  previous_email: string;
  email: string;
  actor: string;
  permanent: boolean;
  note: string;
  occurred_at: string;
  created_at: string;
  identifier: string;
  can_promote: boolean;
  client_version: number;
  current_email: string;
  promoted_at: string | null;
  promoted_by: string;
};
type ClientHistory = {
  client: {
    id: number;
    name: string;
    code: string;
    email: string;
    phone: string;
    address: string;
    contact: string;
    version: number;
    service_addresses?: ClientAddress[];
  };
  email_changes: EmailChange[];
  events: {
    id: number;
    action: string;
    at: string;
    actor: string;
    details: {
      before?: Record<string, unknown>;
      after?: Record<string, unknown>;
      note?: string;
    };
  }[];
};
const display = (value: unknown) =>
  value == null || value === ""
    ? "Não informado"
    : typeof value === "object"
      ? "Dados atualizados"
      : String(value);
const labels: Record<string, string> = {
  email: "E-mail",
  phone: "Telefone",
  address: "Endereço",
  contact: "Pessoa de contato",
  name: "Nome",
  active: "Ativo",
  extra_addresses: "Endereços adicionais",
};
function contactValue(key: string, value: unknown): ReactNode {
  const text = display(value);
  if (key === "address") return <AddressLink address={String(value || "")} />;
  if (key === "phone") {
    const phone = String(value || "");
    if (!phone.trim() || !phoneActions(phone).length) return text;
    return <PhoneLink phone={phone} />;
  }
  return text;
}

function addressRows(client: ClientHistory["client"]): ClientAddress[] {
  const listed = (client.service_addresses || []).filter((row) =>
    String(row.address || "").trim(),
  );
  if (listed.length) return listed;
  const primary = String(client.address || "").trim();
  return primary
    ? [{ id: "primary", label: "Principal", address: primary, source: "primary" }]
    : [];
}

export function ClientOverview({
  clientId,
  onClose,
  initialTab = "data",
  onSeen,
  onChanged,
}: {
  clientId: number;
  onClose: () => void;
  initialTab?: "data" | "history";
  onSeen?: (ids: number[]) => void;
  onChanged?: () => void;
}) {
  const [tab, setTab] = useState(initialTab),
    [data, setData] = useState<ClientHistory | null>(null);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState<number | null>(null);
  const [promoting, setPromoting] = useState<number | null>(null);
  const root = useRef<HTMLElement>(null);
  const owner = useRef(Symbol("client-overview"));
  const reload = async () =>
    setData(await api<ClientHistory>(`/api/clients/${clientId}/history/`));
  useEffect(() => {
    const replace = (event: Event) => {
      if ((event as CustomEvent).detail !== owner.current) onClose();
    };
    window.addEventListener("client-overview-open", replace);
    window.dispatchEvent(
      new CustomEvent("client-overview-open", { detail: owner.current }),
    );
    return () => window.removeEventListener("client-overview-open", replace);
  }, [clientId]);
  useEffect(() => {
    let current = true;
    api<ClientHistory>(`/api/clients/${clientId}/history/`)
      .then((result) => {
        if (!current) return;
        setData(result);
        onSeen?.(result.email_changes.map((row) => row.id));
      })
      .catch((failure) => {
        if (current) setError(failure.message);
      });
    root.current?.focus();
    return () => {
      current = false;
    };
  }, [clientId]);
  return createPortal(
    <>
      <button
        type="button"
        className="client-overview-backdrop"
        aria-label="Fechar dados do cliente"
        onClick={onClose}
      />
      <aside
        ref={root}
        className="client-overview"
        role="dialog"
        aria-modal="true"
        aria-label="Dados do cliente"
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <header>
          <div>
            <h2>{data?.client.name || "Cliente"}</h2>
            {data?.client.code && <small>Código {data.client.code}</small>}
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Fechar dados do cliente"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </header>
        <nav className="detail-tabs">
          <button
            type="button"
            className={tab === "data" ? "active" : ""}
            onClick={() => setTab("data")}
          >
            Dados do cliente
          </button>
          <button
            type="button"
            className={tab === "history" ? "active" : ""}
            onClick={() => setTab("history")}
          >
            Histórico
          </button>
        </nav>
        <div className="client-overview-content">
          <ErrorBox message={error} />
          {!data && !error && <p role="status">Carregando cliente…</p>}
          {data && tab === "data" && (() => {
            const addresses = addressRows(data.client);
            return (
              <dl>
                {(["email", "phone", "contact"] as const).map((key) => (
                  <div key={key}>
                    <dt>{labels[key]}</dt>
                    <dd>{contactValue(key, data.client[key])}</dd>
                  </div>
                ))}
                <div className="client-overview-addresses">
                  <dt>{addresses.length > 1 ? "Endereços" : "Endereço"}</dt>
                  <dd>
                    {addresses.length ? (
                      <ul className="client-overview-address-list">
                        {addresses.map((row) => (
                          <li key={row.id || row.address}>
                            {addresses.length > 1 && (
                              <span className="muted client-overview-address-label">
                                {row.label || "Endereço"}
                              </span>
                            )}
                            <AddressLink address={row.address} />
                          </li>
                        ))}
                      </ul>
                    ) : (
                      "Não informado"
                    )}
                  </dd>
                </div>
              </dl>
            );
          })()}
          {data && tab === "history" && (
            <>
              {data.email_changes.map((row) => (
                <article className="client-email-change" key={row.id}>
                  <div className="client-change-heading">
                    <strong>
                      <Mail size={15} />{" "}
                      {row.permanent || row.promoted_at
                        ? "E-mail permanente"
                        : "E-mail somente nesta O.S."}
                    </strong>
                    <time>{dateTime(row.occurred_at)}</time>
                  </div>
                  <p className="muted">
                    {row.actor}
                    {row.identifier && ` · O.S. #${row.identifier}`}
                  </p>
                  <dl>
                    <div>
                      <dt>E-mail anterior</dt>
                      <dd>{row.previous_email || "Não cadastrado"}</dd>
                    </div>
                    <div>
                      <dt>
                        {row.permanent ? "Novo e-mail" : "E-mail usado na O.S."}
                      </dt>
                      <dd>{row.email}</dd>
                    </div>
                  </dl>
                  {row.note && <p>{row.note}</p>}
                  {row.promoted_at && (
                    <p className="muted">
                      Tornado permanente por {row.promoted_by} ·{" "}
                      {dateTime(row.promoted_at)}
                    </p>
                  )}
                  {row.can_promote &&
                    (promoting === row.id ? (
                      <div className="client-email-promote">
                        <p>
                          E-mail atual:{" "}
                          <strong>{row.current_email || "Não cadastrado"}</strong>
                        </p>
                        <p>
                          Substituir por <strong>{row.email}</strong> no cadastro
                          do cliente?
                        </p>
                        <div className="dialog-actions">
                          <button
                            type="button"
                            className="button secondary"
                            disabled={busy !== null}
                            onClick={() => setPromoting(null)}
                          >
                            Voltar
                          </button>
                          <button
                            type="button"
                            className="button primary"
                            disabled={busy !== null}
                            onClick={async () => {
                              setBusy(row.id);
                              setError("");
                              try {
                                await send(
                                  `/api/client-email-notices/${row.id}/`,
                                  {
                                    action: "promote",
                                    version: row.client_version,
                                  },
                                );
                                await reload();
                                setPromoting(null);
                                onChanged?.();
                              } catch (failure) {
                                setError((failure as Error).message);
                                await reload();
                              } finally {
                                setBusy(null);
                              }
                            }}
                          >
                            Confirmar e-mail permanente
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="button secondary compact"
                        onClick={() => setPromoting(row.id)}
                      >
                        Tornar permanente
                      </button>
                    ))}
                </article>
              ))}
              {data.events
                .filter(
                  (event) =>
                    ![
                      "client_email_delivery",
                      "client_email_promoted",
                    ].includes(event.action),
                )
                .map((event) => (
                  <article
                    className="client-email-change"
                    key={`audit-${event.id}`}
                  >
                    <div className="client-change-heading">
                      <strong>{actionLabel(event.action)}</strong>
                      <time>{dateTime(event.at)}</time>
                    </div>
                    <p className="muted">{event.actor}</p>
                    {Object.entries(event.details.after || {}).map(
                      ([key, value]) => (
                        <p key={key}>
                          <strong>{labels[key] || key}:</strong>{" "}
                          {display(event.details.before?.[key])} →{" "}
                          {display(value)}
                        </p>
                      ),
                    )}
                  </article>
                ))}
              {!data.events.length && !data.email_changes.length && (
                <p className="muted">Nenhuma alteração registrada.</p>
              )}
            </>
          )}
        </div>
      </aside>
    </>,
    document.body,
  );
}

export function ClientEmailCounter({ onChanged }: { onChanged?: () => void }) {
  const [data, setData] = useState<{ unread: number; clients: number[] }>({
    unread: 0,
    clients: [],
  });
  const [target, setTarget] = useState<number | null>(null);
  const cursor = useRef(0),
    queue = useRef<number[]>([]);
  const load = () =>
    api<{ unread: number; clients: number[] }>("/api/client-email-notices/")
      .then(setData)
      .catch(() => {});
  useEffect(() => {
    void load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      {data.unread > 0 && (
        <button
          type="button"
          className="nav-count client-email-count"
          title="Conferir alterações de e-mail dos clientes"
          aria-label={`${data.unread} alterações de e-mail dos clientes`}
          onClick={() => {
            if (target === null) {
              queue.current = data.clients;
              cursor.current = 0;
            }
            const next = queue.current[cursor.current % queue.current.length];
            cursor.current += 1;
            setTarget(next);
          }}
        >
          {data.unread > 99 ? "99+" : data.unread}
        </button>
      )}
      {target !== null && (
        <ClientOverview
          key={target}
          clientId={target}
          initialTab="history"
          onClose={() => setTarget(null)}
          onChanged={() => {
            void load();
            onChanged?.();
          }}
          onSeen={(ids) => {
            Promise.all(
              ids.map((id) =>
                send(`/api/client-email-notices/${id}/`, { action: "seen" }),
              ),
            )
              .then(load)
              .catch(() => {});
          }}
        />
      )}
    </>
  );
}
