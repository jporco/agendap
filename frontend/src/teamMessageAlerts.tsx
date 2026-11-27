import { useEffect, useRef, useState } from "react";
import { MessageSquare, X } from "lucide-react";
import { api, dateTime } from "./api";
import "./teamMessageAlerts.css";
type Alert = {
  id: string;
  sender_name: string;
  subject: string;
  body: string;
  created_at: string;
  version: number;
};
export function TeamMessageAlerts({
  enabled,
  monitor = false,
  fetcher = api,
}: {
  enabled: boolean;
  monitor?: boolean;
  fetcher?: typeof api;
}) {
  const [rows, setRows] = useState<Alert[]>([]),
    [busy, setBusy] = useState(""),
    [error, setError] = useState("");
  const delivered = useRef(new Set<string>()),
    receiptBusy = useRef(false);
  const shownIds = rows
    .slice(0, monitor ? 2 : 1)
    .map((row) => row.id)
    .join(",");
  useEffect(() => {
    if (!enabled || document.hidden || receiptBusy.current) return;
    const ids = shownIds
      .split(",")
      .filter((id) => id && !delivered.current.has(id));
    if (!ids.length) return;
    receiptBusy.current = true;
    const now = new Date().toISOString();
    void fetcher<{ accepted: string[] }>("/api/team-messages/receipts/", {
      method: "POST",
      body: JSON.stringify({
        receipts: ids.map((id) => ({ id, delivered_at: now })),
      }),
    })
      .then((data) => data.accepted.forEach((id) => delivered.current.add(id)))
      .catch(() => {
        /* Keep the card; the next poll retries its delivery receipt. */
      })
      .finally(() => {
        receiptBusy.current = false;
      });
  }, [enabled, fetcher, rows, shownIds]);
  useEffect(() => {
    setRows([]);
    setError("");
    if (!enabled) return;
    let active = true,
      running = false;
    const update = async () => {
      if (running || document.hidden) return;
      running = true;
      try {
        const data = await fetcher<{ results: Alert[] }>(
          "/api/team-messages/alerts/",
        );
        if (active) {
          setRows(data.results);
          setError("");
        }
      } catch (e) {
        if (active) {
          setRows([]);
          setError((e as Error).message);
        }
      } finally {
        running = false;
      }
    };
    void update();
    const timer = setInterval(update, 5000);
    const refresh = () => void update();
    window.addEventListener("team-messages-changed", refresh);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("team-messages-changed", refresh);
    };
  }, [enabled, fetcher]);
  if (!enabled || !rows.length) return null;
  return (
    <aside
      className={`team-message-alerts ${monitor ? "at-monitor" : "floating"}`}
      aria-label="Avisos da equipe"
      aria-live="polite"
    >
      <div className="team-alert-heading">
        <MessageSquare size={16} />
        <strong>Avisos da equipe</strong>
        <span>{rows.length}</span>
      </div>
      <div className="team-alert-list">
        {rows.slice(0, monitor ? 2 : 1).map((row) => (
          <article
            key={row.id}
            className="team-alert"
            aria-label={`Aviso de ${row.sender_name}`}
          >
            <header>
              <strong>{row.subject}</strong>
              <button
                className="button compact secondary"
                disabled={!!busy}
                onClick={async () => {
                  setBusy(row.id);
                  try {
                    await fetcher(`/api/team-messages/${row.id}/action/`, {
                      method: "POST",
                      body: JSON.stringify({
                        action: "close",
                        version: row.version,
                      }),
                    });
                    setRows((old) => old.filter((item) => item.id !== row.id));
                    window.dispatchEvent(new Event("team-messages-changed"));
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setBusy("");
                  }
                }}
              >
                <X size={14} />
                Fechar
              </button>
            </header>
            <p>{row.body}</p>
            <small>
              Enviado por {row.sender_name} · {dateTime(row.created_at)}
            </small>
          </article>
        ))}
      </div>
      {rows.length > (monitor ? 2 : 1) && (
        <small>Mais {rows.length - (monitor ? 2 : 1)} aviso(s) na fila</small>
      )}
      {error && <p role="alert">{error}</p>}
    </aside>
  );
}
