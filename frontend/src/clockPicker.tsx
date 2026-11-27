import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Clock3 } from "lucide-react";

const pad = (n: number) => String(n).padStart(2, "0");
export function ClockPicker({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId(),
    popup = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false),
    [draft, setDraft] = useState([0, 0]);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  const dragging = useRef<0 | 1 | null>(null);
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  useEffect(() => {
    if (!open) return;
    const node = popup.current!;
    node.showPopover();
    const rect = trigger.current!.getBoundingClientRect(),
      box = node.getBoundingClientRect();
    const zoom = box.width / node.offsetWidth || 1;
    setPosition({
      left:
        Math.max(
          8,
          Math.min(rect.right - box.width, innerWidth - box.width - 8),
        ) / zoom,
      top:
        (rect.bottom + box.height + 8 <= innerHeight
          ? rect.bottom + 6
          : Math.max(8, rect.top - box.height - 6)) / zoom,
    });
    node.querySelector<HTMLElement>('[role="slider"]')?.focus();
    const reposition = () => setOpen(false);
    window.addEventListener("resize", reposition);
    return () => {
      node.hidePopover();
      window.removeEventListener("resize", reposition);
    };
  }, [open]);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  function change(index: number, n: number) {
    const max = index ? 60 : 24;
    setDraft((d) => d.map((v, i) => (i === index ? (n + max) % max : v)));
  }
  function key(event: KeyboardEvent, index: number) {
    const delta: Record<string, number> = {
      ArrowRight: 1,
      ArrowUp: 1,
      ArrowLeft: -1,
      ArrowDown: -1,
      PageUp: index ? 5 : 6,
      PageDown: index ? -5 : -6,
    };
    if (event.key in delta) {
      event.preventDefault();
      change(index, draft[index] + delta[event.key]);
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      change(index, event.key === "Home" ? 0 : index ? 59 : 23);
    }
  }
  return (
    <div className="clock-control">
      <input
        type="time"
        aria-label="Horário de início"
        value={value}
        required
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        className="icon-button"
        ref={trigger}
        aria-label="Selecionar horário no relógio"
        aria-expanded={open}
        aria-controls={id}
        disabled={disabled}
        onClick={() => {
          setDraft(
            /^\d{2}:\d{2}$/.test(value) ? value.split(":").map(Number) : [8, 0],
          );
          setOpen((v) => !v);
        }}
      >
        <Clock3 size={16} />
      </button>
      {open && (
        <div
          ref={popup}
          popover="auto"
          id={id}
          role="dialog"
          aria-label="Selecionar horário"
          className="clock-popup"
          style={position}
          onClick={(event) => event.preventDefault()}
          onToggle={(event) => {
            if ((event.nativeEvent as ToggleEvent).newState === "closed")
              setOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              close();
            }
            if (event.key === "Enter") {
              event.preventDefault();
              onChange(draft.map(pad).join(":"));
              close();
            }
          }}
        >
          <header>
            <strong>Horário de início</strong>
            <output>{draft.map(pad).join(":")}</output>
          </header>
          <div
            className="clock-face"
            onPointerDown={(event) => {
              const rect = event.currentTarget.getBoundingClientRect(),
                x = event.clientX - rect.left - rect.width / 2,
                y = event.clientY - rect.top - rect.height / 2;
              const radius = (Math.hypot(x, y) * 280) / rect.width;
              if (radius < 52 || radius > 140) return;
              const index = radius > 100 ? 0 : 1;
              dragging.current = index;
              event.currentTarget.setPointerCapture(event.pointerId);
              change(
                index,
                Math.round(
                  (((Math.atan2(x, -y) + Math.PI * 2) % (Math.PI * 2)) /
                    (Math.PI * 2)) *
                    (index ? 60 : 24),
                ),
              );
            }}
            onPointerMove={(event) => {
              if (
                dragging.current === null ||
                !event.currentTarget.hasPointerCapture(event.pointerId)
              )
                return;
              const rect = event.currentTarget.getBoundingClientRect(),
                x = event.clientX - rect.left - rect.width / 2,
                y = event.clientY - rect.top - rect.height / 2,
                index = dragging.current;
              change(
                index,
                Math.round(
                  (((Math.atan2(x, -y) + Math.PI * 2) % (Math.PI * 2)) /
                    (Math.PI * 2)) *
                    (index ? 60 : 24),
                ),
              );
            }}
            onPointerUp={() => {
              dragging.current = null;
            }}
            onPointerCancel={() => {
              dragging.current = null;
            }}
          >
            {[0, 1].map((index) => (
              <div
                key={index}
                className={`clock-ring ring-${index}`}
                role="slider"
                tabIndex={0}
                aria-label={index ? "Minutos" : "Horas"}
                aria-valuemin={0}
                aria-valuemax={index ? 59 : 23}
                aria-valuenow={draft[index]}
                aria-valuetext={pad(draft[index])}
                onKeyDown={(event) => key(event, index)}
              >
                {Array.from({ length: index ? 12 : 24 }, (_, n) => {
                  const v = index ? n * 5 : n,
                    angle = (n / (index ? 12 : 24)) * Math.PI * 2,
                    radius = index ? 78 : 121;
                  return (
                    <span
                      key={v}
                      aria-hidden="true"
                      className={draft[index] === v ? "selected" : ""}
                      style={{
                        left: `${140 + Math.sin(angle) * radius}px`,
                        top: `${140 - Math.cos(angle) * radius}px`,
                      }}
                    >
                      {pad(v)}
                    </span>
                  );
                })}
                {index === 1 && draft[1] % 5 !== 0 && (
                  <span
                    className="selected minute-exact"
                    aria-hidden="true"
                    style={{
                      left: `${140 + Math.sin((draft[1] / 60) * Math.PI * 2) * 78}px`,
                      top: `${140 - Math.cos((draft[1] / 60) * Math.PI * 2) * 78}px`,
                    }}
                  >
                    {pad(draft[1])}
                  </span>
                )}
              </div>
            ))}
            <div className="clock-center" aria-hidden="true">
              <span>Horas</span>
              <small>Minutos</small>
            </div>
          </div>
          <p className="clock-hint">
            Horas no anel externo · minutos no interno
          </p>
          <footer>
            <button type="button" className="button secondary" onClick={close}>
              Cancelar
            </button>
            <button
              type="button"
              className="button primary"
              onClick={() => {
                onChange(draft.map(pad).join(":"));
                close();
              }}
            >
              Aplicar horário
            </button>
          </footer>
        </div>
      )}
    </div>
  );
}
