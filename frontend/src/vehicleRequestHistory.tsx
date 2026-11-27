import { useEffect, useState } from "react";
import { Car, ChevronLeft, ChevronRight } from "lucide-react";
import { api, dateTime } from "./api";
import { Empty, ErrorBox, Panel } from "./components";
import { VehicleRequestDetails } from "./vehicleRequestDetails";
import { vehicleRequestOutcome, type VehicleRequestHistoryRow } from "./vehicleDistanceNotices";

type HistoryPage = { results: VehicleRequestHistoryRow[]; next: number | null };

export function VehicleRequestHistory() {
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<HistoryPage>();
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<VehicleRequestHistoryRow>();
  useEffect(()=>{if(selected?.group_key){const current=page?.results.find(row=>row.group_key===selected.group_key);if(current&&current!==selected)setSelected(current);}},[page,selected]);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      if (document.hidden) return;
      void api<HistoryPage>(`/api/dispatch/vehicle-requests/?history=1&offset=${offset}`, {signal: controller.signal})
        .then((data) => { if (!controller.signal.aborted) { setPage(data); setError(""); } })
        .catch((err) => {
          if (!controller.signal.aborted) { setPage(undefined); setError(err.message); }
        });
    };
    refresh();
    const timer = window.setInterval(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [offset]);

  return (
    <section aria-label="Histórico de solicitações de carro">
      <ErrorBox message={error} />
      {!page && !error && <p role="status" className="muted">Carregando solicitações…</p>}
      {page && !page.results.length && <Empty title="Nenhuma solicitação registrada" />}
      <div className="message-list">
        {page?.results.map((row) => (
          <button type="button" className="message-list-row" key={row.id} aria-haspopup="dialog" onClick={() => setSelected(row)}>
            <span className="message-symbol"><Car size={17} aria-hidden="true" /></span>
            <span className="vehicle-history-summary">
              <strong>{row.client}</strong>
              <span>{row.requester} · {row.vehicle}{(row.events?.length ?? 0)>1 && ` · ${row.events!.length} acontecimentos`}</span>
            </span>
            <span className="vehicle-history-outcome">
              <strong>{vehicleRequestOutcome(row)}</strong>
              <small>{dateTime(row.created_at)}</small>
            </span>
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        ))}
      </div>
      {!!(offset || page?.next != null) && (
        <div className="vehicle-history-pages">
          <button type="button" className="button secondary compact" disabled={!offset}
            onClick={() => { setPage(undefined); setOffset(Math.max(0, offset - 20)); }}><ChevronLeft size={15} />Anterior</button>
          <button type="button" className="button secondary compact" disabled={page?.next == null}
            onClick={() => { if (page?.next != null) { setOffset(page.next); setPage(undefined); } }}>Próxima<ChevronRight size={15} /></button>
        </div>
      )}
      {selected && page && (
        <Panel title={vehicleRequestOutcome(selected)} subtitle={`#${selected.identifier} · ${selected.client}`}
          className="vehicle-request-history-panel" onClose={() => setSelected(undefined)}>
          <div className="panel-body vehicle-request-info">
            <VehicleRequestDetails row={selected} />
            {(selected.events?.length ?? 0)>1 && <section aria-label="Acontecimentos da solicitação">
              {selected.events!.map(event=><div className="vehicle-request-copy" key={event.id}>
                <strong>{vehicleRequestOutcome(event)}</strong><small className="muted"> · {dateTime(event.created_at)}</small>
                {event.reason && <p>{event.reason}</p>}
                {event.decision_reason && <p>{event.decided_by}: {event.decision_reason}</p>}
              </div>)}
            </section>}
            <div className="vehicle-request-copy">
              <strong>Pedido registrado</strong><p>{dateTime(selected.created_at)}</p>
            </div>
            {selected.decided_at && selected.decided_by && (
              <div className="vehicle-request-copy">
                <strong>Decisão registrada por {selected.decided_by}</strong>
                <p>{dateTime(selected.decided_at)}{selected.decision_reason && ` · ${selected.decision_reason}`}</p>
              </div>
            )}
            {selected.acknowledged && <span className="muted">Ciência confirmada por você</span>}
          </div>
        </Panel>
      )}
    </section>
  );
}
