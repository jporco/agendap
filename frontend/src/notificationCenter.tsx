import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Bell, Navigation } from "lucide-react";
import { dateTime } from "./api";
import { noticeText } from "./noticeText";
import type { Note } from "./types";
import type { BookingDraft } from "./operations";
export function NotificationCenter({
  notes,
  drafts,
  onRead,
  onOpen,
}: {
  notes: Note[];
  drafts: BookingDraft[];
  onRead: () => void;
  onOpen: (note: Note) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div className="notification-center" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="icon-button notification-button"
        aria-label="Notificações"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Bell size={19} />
        {(drafts.length > 0 || notes.some((n) => !n.read)) && <i />}
      </button>
      {open && (
        <section
          className="notification-popover expanded"
          aria-label="Central de notificações"
        >
          <div className="section-label">
            <strong>Notificações</strong>
            <button type="button" className="text-button" onClick={onRead}>
              Marcar como lidas
            </button>
          </div>
          {!notes.length && <p className="muted">Nenhuma notificação</p>}
          {notes.map((n) => {
            const danger = [
                "cancelled",
                "deleted",
                "reservation_cancelled",
              ].includes(n.kind || ""),
              changed = [
                "updated",
                "rescheduled",
                "swap",
                "corrected",
                "correct_completed",
                "mobile_sync_issue",
              ].includes(n.kind || ""),
              text = noticeText(n);
            return (
              <button
                type="button"
                className={`notification ${n.read ? "read" : ""} ${n.kind === "dispatch_suggestion" ? "notice-suggestion" : danger ? "notice-danger" : changed ? "notice-warning" : ""}`}
                key={n.id}
                onClick={() => {
                  onOpen(n);
                  setOpen(false);
                }}
              >
                <strong>{n.kind === "dispatch_suggestion" && <Navigation size={13} aria-hidden="true" />}{text.title}</strong>
                {text.lines.map((line, index) =>
                  index === text.lines.length - 1 ? (
                    <small key={index}>{line}</small>
                  ) : (
                    <span key={index}>{line}</span>
                  ),
                )}
              </button>
            );
          })}
        </section>
      )}
    </div>
  );
}

export function BookingPresence({ drafts }: { drafts: BookingDraft[] }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const header = ref.current?.closest<HTMLElement>(".topbar");
    if (!header) return;
    const measure = () =>
      header.style.setProperty(
        "--office-notice-top",
        `${Math.ceil(header.getBoundingClientRect().height) + 8}px`,
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => {
      observer.disconnect();
      header.style.removeProperty("--office-notice-top");
    };
  }, [drafts.length > 0]);
  if (!drafts.length) return null;
  return (
    <section
      ref={ref}
      className="booking-top-presence"
      aria-label="Agendamentos em edição"
      aria-live="polite"
    >
      {drafts.map((d) => (
        <div className="live-booking" key={d.token}>
          <strong>{d.name} está agendando</strong>
          <span>
            {d.technician_name || `Técnico ${d.technician}`} ·{" "}
            {dateTime(d.starts_at)}
            {d.client_name && ` · ${d.client_name}`}
          </span>
        </div>
      ))}
    </section>
  );
}
