import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Car, ChevronRight, MapPin } from "lucide-react";
import { time } from "../api";
import type { ProximitySuggestion } from "../types";
import { vehicleAlertTitle, type VehicleDistanceNotice, type VehicleRequestAction } from "../vehicleDistanceNotices";
import { MonitorAuthError, monitorApi, retainSnapshot } from "./api";
import "./operationalAlerts.css";

export type ScheduleConflict = {
  key: string;
  resource: string;
  window_start: string;
  window_end: string;
  appointments: { id: number; identifier: string; client: string; technician: string }[];
};
type Alerts = {
  vehicles: VehicleDistanceNotice[];
  suggestions: (ProximitySuggestion & { key: string })[];
  conflicts: ScheduleConflict[];
};
export type OperationalSelection =
  | { kind: "vehicles"; ids: number[] }
  | { kind: "vehicle"; id: number; group?: number[] }
  | { kind: "conflict" | "nearby"; key: string };
const empty: Alerts = { vehicles: [], suggestions: [], conflicts: [] };

export function useMonitorOperationalAlerts(userId: number | undefined, day: string) {
  const [snapshot, setSnapshot] = useState<{ scope: string; alerts: Alerts }>();
  const [selected, setSelected] = useState<{ scope: string; choice: OperationalSelection }>();
  const origin = useRef<HTMLButtonElement | null>(null);
  const revision = useRef(0);
  const scope = userId ? `${userId}:${day}` : "";
  useEffect(() => {
    if (!scope) return;
    const request = new AbortController();
    let running = false;
    async function refresh() {
      if (document.hidden || running || request.signal.aborted) return;
      running = true;
      const started = revision.current;
      try {
        const next = await monitorApi<Alerts>(`/api/monitor/dispatch-alerts/?date=${day}`, {
          signal: request.signal,
        });
        if (!request.signal.aborted && started === revision.current)
          setSnapshot((old) => retainSnapshot(old, { scope, alerts: next }));
      } catch (err) {
        if (!request.signal.aborted && (err instanceof MonitorAuthError || (err as { status?: number }).status === 403))
          setSnapshot(undefined);
      } finally {
        running = false;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 6_500);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      request.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [scope, day]);

  function choose(choice: OperationalSelection, trigger?: HTMLButtonElement) {
    if (trigger) origin.current = trigger;
    setSelected({ scope, choice });
  }
  function close() {
    setSelected(undefined);
    const trigger = origin.current;
    origin.current = null;
    requestAnimationFrame(() => {
      const target = trigger?.isConnected ? trigger : document.querySelector<HTMLElement>(".monitor-top button");
      target?.focus({ preventScroll: true });
    });
  }
  const respond = useCallback(async (id: number, action: VehicleRequestAction, reason: string) => {
    await monitorApi(`/api/dispatch/vehicle-requests/${id}/`, {
      method: "POST",
      body: JSON.stringify({ action, reason }),
    });
    if (action !== "contact") {
      revision.current++;
      setSnapshot((old) => old?.scope === scope ? {
        scope, alerts: { ...old.alerts, vehicles: old.alerts.vehicles.filter((row) => row.id !== id) },
      } : old);
    }
  }, [scope]);

  const acknowledgeSuggestion = useCallback(async (key: string) => {
    const data = await monitorApi<{ suggestions: (ProximitySuggestion & { key: string })[] }>("/api/dispatch/suggestions/", {
      method: "POST", body: JSON.stringify({ date: day }),
    });
    const id = data.suggestions.find((row) => row.key === key)?.notification_id;
    if (id) await monitorApi(`/api/dispatch/suggestions/${id}/`, {method: "POST", body: "{}"});
    revision.current++;
    setSnapshot((old) => old?.scope === scope ? {
      scope, alerts: { ...old.alerts, suggestions: old.alerts.suggestions.filter((row) => row.key !== key) },
    } : old);
  }, [day, scope]);

  return {
    ...(scope && snapshot?.scope === scope ? snapshot.alerts : empty),
    selection: scope && selected?.scope === scope ? selected.choice : undefined,
    choose, close, respond, acknowledgeSuggestion,
  };
}

export type MonitorOperationalFeed = ReturnType<typeof useMonitorOperationalAlerts>;

function AlertButton({ title, description, icon, state, onOpen }: {
  title: string; description: string; icon: ReactNode; state: string;
  onOpen: (trigger: HTMLButtonElement) => void;
}) {
  return (
    <button type="button" className="monitor-operation-card" data-state={state} aria-haspopup="dialog"
      onClick={(event) => onOpen(event.currentTarget)}>
      <span className="monitor-operation-icon" aria-hidden="true">{icon}</span>
      <span className="monitor-operation-copy">
        <strong>{title}</strong>
        <small title={description}>{description}</small>
      </span>
      <ChevronRight className="monitor-operation-chevron" size={15} aria-hidden="true" />
    </button>
  );
}

export function MonitorVehicleNotices({ rows, feed }: { rows: VehicleDistanceNotice[]; feed: MonitorOperationalFeed }) {
  if (!rows.length) return null;
  const ids = rows.map((row) => row.id);
  return (
    <div className="monitor-vehicle-notices" aria-label="Solicitações de carro">
      {(rows.length > 2 ? rows.slice(0, 1) : rows).map((row) => (
        <AlertButton key={row.id} title={vehicleAlertTitle(row)} description={row.client}
          state={row.state} icon={<Car size={16} />}
          onOpen={(trigger) => feed.choose({ kind: "vehicle", id: row.id }, trigger)} />
      ))}
      {rows.length > 2 && (
        <AlertButton title={`Ver todos os ${rows.length} avisos`} description="Solicitações de carro"
          state="pending" icon={<Car size={16} />}
          onOpen={(trigger) => feed.choose({ kind: "vehicles", ids }, trigger)} />
      )}
    </div>
  );
}

export function MonitorOperationsRail({ feed, vehicles, extraCount, children }: {
  feed: MonitorOperationalFeed;
  vehicles: VehicleDistanceNotice[];
  extraCount: number;
  children: ReactNode;
}) {
  const total = feed.suggestions.length + feed.conflicts.length + vehicles.length + extraCount;
  if (!total) return null;
  return (
    <aside className="monitor-operations-rail" aria-label="Avisos operacionais" tabIndex={0}>
      <div className="monitor-operation-rail-heading"><strong>Avisos operacionais</strong><span>{total}</span></div>
      <MonitorVehicleNotices rows={vehicles} feed={feed} />
      {children}
      {feed.conflicts.map((row) => (
        <AlertButton key={row.key} title="Horários sobrepostos"
          description={`${row.resource} · ${time(row.window_start)}–${time(row.window_end)}`}
          state="conflict" icon={<AlertTriangle size={16} />}
          onOpen={(trigger) => feed.choose({ kind: "conflict", key: row.key }, trigger)} />
      ))}
      {feed.suggestions.map((row) => (
        <AlertButton key={row.key} title="Atendimentos próximos" description={`${row.distance} m · ${row.client}`}
          state="nearby" icon={<MapPin size={16} />}
          onOpen={(trigger) => feed.choose({ kind: "nearby", key: row.key }, trigger)} />
      ))}
    </aside>
  );
}
