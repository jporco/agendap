import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { CalendarEntry } from "./calendarEntries";

export function CalendarOverflow({
  day,
  entries,
  hiddenCount,
  reducedColors = false,
  expanded,
  onToggle,
  renderEntry,
}: {
  day: string;
  entries: CalendarEntry[];
  hiddenCount: number;
  reducedColors?: boolean;
  expanded: boolean;
  onToggle: () => void;
  renderEntry: (
    entry: CalendarEntry,
    previewHover: (active: boolean) => void,
  ) => ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({
    left: 0,
    top: 0,
    maxHeight: "70vh",
  });
  const trigger = useRef<HTMLButtonElement>(null),
    popup = useRef<HTMLDivElement>(null);
  const opening = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const closing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const focusList = useRef(false);
  const popupInside = useRef(false);
  const activePreviews = useRef(new Set<string>());
  const hoverHandlers = useRef(new Map<string, (active: boolean) => void>());
  const clear = useCallback(() => {
    clearTimeout(opening.current);
    clearTimeout(closing.current);
  }, []);
  const close = useCallback(() => {
    clear();
    popupInside.current = false;
    activePreviews.current.clear();
    setOpen(false);
  }, [clear]);
  const leave = useCallback(() => {
    clear();
    if (
      popupInside.current ||
      activePreviews.current.size ||
      popup.current?.contains(document.activeElement)
    )
      return;
    closing.current = setTimeout(() => setOpen(false), 220);
  }, [clear]);
  const previewHover = useCallback(
    (key: string, active: boolean) => {
      if (active) activePreviews.current.add(key);
      else activePreviews.current.delete(key);
      if (activePreviews.current.size) clear();
      else leave();
    },
    [clear, leave],
  );
  function hoverHandler(entry: CalendarEntry) {
    const key = `${entry.kind}-${entry.value.id}`;
    if (!hoverHandlers.current.has(key))
      hoverHandlers.current.set(key, (active) => previewHover(key, active));
    return hoverHandlers.current.get(key)!;
  }
  const schedule = () => {
    clear();
    opening.current = setTimeout(() => setOpen(true), 1000);
  };
  useEffect(() => clear, [clear]);
  useEffect(() => {
    if (!open) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
        trigger.current?.focus();
        clear();
      }
    };
    const outside = (event: PointerEvent) => {
      const target = event.target as Element;
      if (
        !popup.current?.contains(target) &&
        !trigger.current?.contains(target) &&
        !target.closest(".appointment-preview")
      )
        close();
    };
    const scroll = (event: Event) => {
      const target = event.target as Element;
      if (
        !popup.current?.contains(target) &&
        !target.closest?.(".appointment-preview")
      )
        close();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", outside);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", scroll, true);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", scroll, true);
    };
  }, [open, close, clear]);
  useLayoutEffect(() => {
    if (!open || !popup.current || !trigger.current) return;
    const anchor = trigger.current.getBoundingClientRect(),
      rect = popup.current.getBoundingClientRect();
    const zoom = rect.width / popup.current.offsetWidth || 1;
    const belowSpace = innerHeight - anchor.bottom - 16,
      aboveSpace = anchor.top - 16;
    const below =
      belowSpace >= Math.min(rect.height, 280) || belowSpace >= aboveSpace;
    const height = Math.max(60, below ? belowSpace : aboveSpace);
    setPosition({
      left:
        Math.max(8, Math.min(anchor.left, innerWidth - rect.width - 8)) / zoom,
      top:
        (below
          ? anchor.bottom + 6
          : Math.max(8, anchor.top - Math.min(rect.height, height) - 6)) / zoom,
      maxHeight: `${Math.min(480, height / zoom)}px`,
    });
    if (focusList.current) {
      popup.current
        .querySelector<HTMLButtonElement>(".event-open, .reservation-card")
        ?.focus();
      focusList.current = false;
    }
  }, [open, entries.length, day]);
  const label = new Date(day + "T12:00:00").toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "long",
  });
  return (
    <>
      <button
        ref={trigger}
        className="more-events"
        aria-expanded={expanded}
        aria-controls={open ? id : undefined}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") schedule();
        }}
        onPointerLeave={leave}
        onFocus={schedule}
        onBlur={leave}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            clear();
            if (open) {
              popup.current
                ?.querySelector<HTMLButtonElement>(
                  ".event-open, .reservation-card",
                )
                ?.focus();
              return;
            }
            focusList.current = true;
            setOpen(true);
          }
        }}
        onClick={() => {
          close();
          onToggle();
        }}
      >
        {expanded
          ? "Recolher"
          : `+${hiddenCount} ${entries.slice(-hiddenCount).some((entry) => entry.kind === "reservation") ? "itens" : "atendimentos"}`}
      </button>
      {open &&
        createPortal(
          <div
            ref={popup}
            id={id}
            role="region"
            aria-label={`Todos os horários de ${label}`}
            className={`calendar-overflow${reducedColors ? " reduced-colors" : ""}`}
            style={position}
            onPointerEnter={() => {
              popupInside.current = true;
              clear();
            }}
            onPointerLeave={() => {
              popupInside.current = false;
              leave();
            }}
            onFocus={clear}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) leave();
            }}
          >
            <header>
              <div>
                <strong>{label}</strong>
                <span>{entries.length} horário(s) no dia</span>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Fechar horários ocultos"
                onClick={() => {
                  close();
                  trigger.current?.focus();
                  clear();
                }}
              >
                <X size={16} />
              </button>
            </header>
            <div className="calendar-overflow-events" onClick={close}>
              {entries.map((entry) => renderEntry(entry, hoverHandler(entry)))}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
