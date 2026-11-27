import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Pause, Play } from "lucide-react";
import { dateTime, statusLabels, time } from "../api";
import { actionLabel } from "../auditHistory";
import type { BookingDraft } from "../operations";

export type AgendaActivity = {
  id: number;
  kind: string;
  at: string;
  received_at: string;
  actor: string;
  identifier: string;
  client_name: string;
  technician_name: string;
  starts_at: string;
};
const RECENT_MS = 10 * 60_000;
const received = (row: AgendaActivity) => Date.parse(row.received_at || row.at);

export function MonitorActivity({
  rows,
  drafts,
  now,
}: {
  rows: AgendaActivity[];
  drafts: BookingDraft[];
  now: number;
}) {
  const liveDrafts = drafts.filter(
    (d) => !d.expires_at || Date.parse(d.expires_at) > now,
  );
  const [booking, setBooking] = useState<{ key: string; at: number; drafts: BookingDraft[] }>();
  const draftKey = JSON.stringify(liveDrafts.map((draft) =>
    [draft.token, draft.name, draft.client_name, draft.technician, draft.starts_at, draft.ends_at]));
  useEffect(() => {
    if (!liveDrafts.length) return;
    setBooking((old) => old?.key === draftKey ? old : { key: draftKey, at: now, drafts: liveDrafts });
  }, [draftKey]);
  const newest = rows.reduce((latest, row) => Math.max(latest, received(row) || 0), 0);
  const active = booking && now - booking.at < RECENT_MS && booking.at >= newest
    ? booking.drafts : [];
  const bookingLive = active.length > 0 && liveDrafts.some((draft) =>
    active.some((snapshot) => snapshot.token === draft.token));
  const [paused, setPaused] = useState(false),
    [anchor, setAnchor] = useState<DOMRect | null>(null),
    [position, setPosition] = useState({ left: 8, top: 8 });
  const id = useId(),
    popup = useRef<HTMLDivElement>(null);
  const close = () => setAnchor(null);
  useEffect(() => {
    if (!active.length) close();
  }, [active.length]);
  useEffect(() => {
    if (!anchor) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("resize", close);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", key);
    };
  }, [anchor]);
  useLayoutEffect(() => {
    if (!anchor || !popup.current) return;
    const rect = popup.current.getBoundingClientRect(),
      zoom = rect.width / popup.current.offsetWidth || 1;
    setPosition({
      left:
        Math.max(8, Math.min(anchor.left, innerWidth - rect.width - 8)) / zoom,
      top: Math.max(8, anchor.top - rect.height - 8) / zoom,
    });
  }, [anchor, active.length]);
  const observed = useRef(new Set<number>());
  const [queue, setQueue] = useState<AgendaActivity[]>([]);
  const [heldId, setHeldId] = useState<number>();
  const viewport = useRef<HTMLDivElement>(null),
    track = useRef<HTMLDivElement>(null);
  const [travel, setTravel] = useState({ width: 500, seconds: 20 });
  useEffect(() => {
    const fresh = rows
      .filter(
        (row) =>
          !observed.current.has(row.id) &&
          received(row) >= now - RECENT_MS,
      )
      .sort(
        (a, b) =>
          Date.parse(a.received_at || a.at) -
            Date.parse(b.received_at || b.at) || a.id - b.id,
      );
    for (const row of rows) observed.current.add(row.id);
    if (observed.current.size > 512)
      observed.current = new Set([...observed.current].slice(-256));
    setQueue((previous) => {
      const kept = previous.filter(
        (row) => received(row) >= now - RECENT_MS,
      );
      if (!fresh.length && kept.length === previous.length) return previous;
      const all = [...kept.filter((row) => !fresh.length || row.id !== heldId), ...fresh];
      return all.length > 48 ? [all[0], ...all.slice(-47)] : all;
    });
  }, [rows, now, heldId]);
  const current = queue[0];
  const text = current
    ? `${time(current.at)} · ${current.actor}: ${statusLabels[current.kind] || actionLabel(current.kind)} · #${current.identifier} · ${current.client_name} · ${current.technician_name} · ${dateTime(current.starts_at)}`
    : "";
  useLayoutEffect(() => {
    if (!viewport.current || !track.current) return;
    const width = viewport.current.clientWidth;
    setTravel({
      width,
      seconds: Math.max(10, (width + track.current.scrollWidth) / 65),
    });
  }, [current?.id, active.length]);
  return (
    <div className="monitor-activity" aria-label="Acontecimentos da agenda">
      {active.length ? (
        <button
          type="button"
          className="monitor-booking-current"
          aria-describedby={anchor ? id : undefined}
          onPointerEnter={(e) => {
            if (e.pointerType === "mouse")
              setAnchor(e.currentTarget.getBoundingClientRect());
          }}
          onPointerLeave={close}
          onFocus={(e) => setAnchor(e.currentTarget.getBoundingClientRect())}
          onBlur={close}
          onClick={(e) => setAnchor(e.currentTarget.getBoundingClientRect())}
        >
          <i />
          {active[0].name}{bookingLive ? " está agendando" : " · agendamento recente"}
          {active.length > 1 ? ` · mais ${active.length - 1}` : ""}
        </button>
      ) : text ? (
        <>
          <div
            ref={viewport}
            className={`monitor-ticker${paused ? " is-paused" : ""}`}
            tabIndex={0}
            aria-label={text}
            title={text}
          >
            <div
              key={current.id}
              ref={track}
              className={`monitor-ticker-track${heldId === current.id ? " is-held" : ""}`}
              style={
                {
                  animationDuration: `${travel.seconds}s`,
                  "--ticker-start": `${travel.width}px`,
                } as import("react").CSSProperties
              }
              onAnimationEnd={(e) => {
                if (e.animationName !== "monitor-news") return;
                if (queue.length > 1) {
                  setQueue((previous) => previous.filter((row) => row.id !== current.id));
                } else setHeldId(current.id);
              }}
              aria-hidden="true"
            >
              <span>{text}</span>
            </div>
          </div>
          <button
            type="button"
            className="monitor-ticker-pause"
            aria-label={
              paused ? "Continuar acontecimentos" : "Pausar acontecimentos"
            }
            onClick={() => setPaused((v) => !v)}
          >
            {paused ? <Play size={12} /> : <Pause size={12} />}
          </button>
        </>
      ) : (
        <span className="monitor-activity-empty">
          Sem acontecimentos recentes
        </span>
      )}
      {anchor &&
        active.length > 0 &&
        createPortal(
          <div
            id={id}
            role="tooltip"
            aria-label="Agendamentos em andamento"
            ref={popup}
            className="reservation-preview monitor-booking-preview"
            style={position}
          >
            <header>
              <strong>{bookingLive ? "Agendando agora" : "Agendamento recente"}</strong>
            </header>
            {active.map((d) => (
              <section key={d.token}>
                <strong>{d.name}</strong>
                <p>{d.client_name || "Cliente em seleção"}</p>
                <small>
                  {d.technician_name || "Técnico"} · {dateTime(d.starts_at)} —{" "}
                  {time(d.ends_at)}
                </small>
              </section>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
