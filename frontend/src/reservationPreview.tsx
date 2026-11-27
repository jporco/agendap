import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { dateTime, time } from "./api";
import type { Reservation } from "./calendarBlocks";

export function ReservationPreview({
  row,
  children,
}: {
  row: Reservation;
  children: (id?: string) => ReactNode;
}) {
  const id = useId(),
    popup = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null),
    [position, setPosition] = useState({ left: 8, top: 8 });
  const close = () => setAnchor(null);
  useEffect(() => {
    if (!anchor) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [anchor]);
  useLayoutEffect(() => {
    if (!anchor || !popup.current) return;
    const rect = popup.current.getBoundingClientRect(),
      zoom = rect.width / popup.current.offsetWidth || 1;
    setPosition({
      left:
        Math.max(8, Math.min(anchor.left, innerWidth - rect.width - 8)) / zoom,
      top:
        (anchor.bottom + rect.height + 8 < innerHeight
          ? anchor.bottom + 6
          : Math.max(8, anchor.top - rect.height - 6)) / zoom,
    });
  }, [anchor, row]);
  const show = (node: HTMLElement) =>
    setAnchor((node.firstElementChild || node).getBoundingClientRect());
  return (
    <div
      className="reservation-hover"
      onPointerOver={(e) => {
        if (e.pointerType === "mouse" && !e.buttons && !anchor)
          show(e.currentTarget);
      }}
      onPointerLeave={close}
      onFocus={(e) => show(e.currentTarget)}
      onBlur={close}
      onPointerDownCapture={close}
      onClickCapture={close}
    >
      {children(anchor ? id : undefined)}
      {anchor &&
        createPortal(
          <div
            ref={popup}
            id={id}
            role="tooltip"
            aria-label="Detalhes da reserva"
            className="reservation-preview"
            style={position}
          >
            <header>
              <strong>
                {time(row.starts_at)} — Reservado — {time(row.ends_at)}
              </strong>
              <span>{row.technician_name}</span>
            </header>
            <p>{row.note?.trim() || "Sem descrição adicional."}</p>
            <dl>
              <div>
                <dt>Reservado por</dt>
                <dd>{row.creator_name}</dd>
              </div>
              <div>
                <dt>Registrado em</dt>
                <dd>{dateTime(row.created_at)}</dd>
              </div>
            </dl>
          </div>,
          document.body,
        )}
    </div>
  );
}
