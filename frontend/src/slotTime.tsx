import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export function FreeSlotLabel({ start, end }: { start: string; end: string }) {
  return (
    <span className="free-slot-label">
      <time>{start}</time> - <strong>Livre</strong> - <time>{end}</time>
    </span>
  );
}

export function SlotTime({
  time,
  endTime,
  technician,
  onSchedule,
  inline = false,
}: {
  time: string;
  endTime?: string;
  technician: string;
  onSchedule: () => void;
  inline?: boolean;
}) {
  const id = useId();
  const [hint, setHint] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLSpanElement>(null);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    if (!inline || !hint || !button.current || !popup.current) return;
    const place = () => {
      const anchor = button.current!.getBoundingClientRect();
      const rect = popup.current!.getBoundingClientRect();
      setPosition({
        left: Math.max(
          8,
          Math.min(anchor.left, window.innerWidth - rect.width - 8),
        ),
        top:
          anchor.top >= rect.height + 12
            ? anchor.top - rect.height - 4
            : anchor.bottom + 4,
      });
    };
    const close = () => setHint(false);
    place();
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [inline, hint]);
  const balloon = hint ? (
    <span
      ref={popup}
      className={`slot-time-hint${inline ? " inline-slot-hint" : ""}`}
      style={inline ? position : undefined}
      id={id}
      role="tooltip"
      onPointerOver={(event) => event.stopPropagation()}
      onMouseLeave={(event) => {
        if (!button.current?.contains(event.relatedTarget as Node))
          setHint(false);
      }}
    >
      Clique para agendar aqui
    </span>
  ) : null;
  return (
    <span
      className={`slot-time-control${inline ? " inline-slot-time" : ""}`}
      onMouseEnter={() => setHint(true)}
      onMouseLeave={(event) => {
        if (!popup.current?.contains(event.relatedTarget as Node))
          setHint(false);
      }}
      onFocus={() => setHint(true)}
      onBlur={() => setHint(false)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setHint(false);
          event.stopPropagation();
        }
      }}
    >
      <button
        ref={button}
        type="button"
        className="slot-time"
        aria-label={`Agendar para ${technician} às ${time}`}
        aria-describedby={hint ? id : undefined}
        onClick={(event) => {
          event.stopPropagation();
          setHint(false);
          onSchedule();
        }}
      >
        {endTime ? <FreeSlotLabel start={time} end={endTime} /> : time}
      </button>
      {inline && balloon ? createPortal(balloon, document.body) : balloon}
    </span>
  );
}
