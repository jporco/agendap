import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useId,
  type ReactNode,
  type InputHTMLAttributes,
} from "react";
import {
  X,
  LoaderCircle,
  AlertCircle,
  Search,
  Check,
  PenLine,
  RotateCcw,
  Eye,
  EyeOff,
  Minus,
  GripVertical,
} from "lucide-react";
import { initials, statusLabels } from "./api";
import { createPortal } from "react-dom";

export function PasswordInput(
  props: Omit<InputHTMLAttributes<HTMLInputElement>, "type">,
) {
  const [visible, setVisible] = useState(false);
  const generatedId = useId();
  const id = props.id || generatedId;
  return (
    <span className="password-control">
      <input {...props} id={id} type={visible ? "text" : "password"} />
      <button
        type="button"
        className="icon-button password-toggle"
        aria-label={visible ? "Ocultar senha" : "Mostrar senha"}
        title={visible ? "Ocultar senha" : "Mostrar senha"}
        aria-pressed={visible}
        aria-controls={id}
        disabled={props.disabled}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => setVisible((value) => !value)}
      >
        {visible ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </span>
  );
}

export function Avatar({
  name,
  image,
  preview,
  color = "#1464d8",
  small = false,
}: {
  name: string;
  image?: string | null;
  preview?: string | null;
  color?: string;
  small?: boolean;
}) {
  const anchor = useRef<HTMLSpanElement>(null),
    popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false),
    [failed, setFailed] = useState(false);
  const [position, setPosition] = useState({ left: 8, top: 8 });
  useEffect(() => {
    setFailed(false);
    setOpen(false);
  }, [image]);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", key);
    };
  }, [open]);
  useLayoutEffect(() => {
    if (!open || !anchor.current || !popup.current) return;
    const a = anchor.current.getBoundingClientRect(),
      p = popup.current.getBoundingClientRect();
    const zoom = p.width / popup.current.offsetWidth || 1;
    setPosition({
      left: Math.max(8, Math.min(a.left, innerWidth - p.width - 8)) / zoom,
      top:
        (a.bottom + p.height + 12 < innerHeight
          ? a.bottom + 8
          : Math.max(8, a.top - p.height - 8)) / zoom,
    });
  }, [open]);
  const hasPhoto = !!image && !failed;
  return (
    <>
      <span
        ref={anchor}
        className={`avatar ${small ? "small" : ""}`}
        style={{ background: color + "18", color }}
        tabIndex={hasPhoto ? 0 : undefined}
        aria-label={hasPhoto ? `Foto de ${name}` : undefined}
        onMouseEnter={() => hasPhoto && setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => hasPhoto && setOpen(true)}
        onBlur={() => setOpen(false)}
      >
        {hasPhoto ? (
          <img
            src={image!}
            alt={name}
            loading="lazy"
            onError={() => setFailed(true)}
          />
        ) : (
          initials(name)
        )}
      </span>
      {open &&
        hasPhoto &&
        createPortal(
          <div
            ref={popup}
            className="avatar-preview"
            role="tooltip"
            style={position}
          >
            <img src={preview || image!} alt={`Foto ampliada de ${name}`} />
            <strong>{name}</strong>
          </div>,
          anchor.current?.closest("dialog") || document.body,
        )}
    </>
  );
}
export function Badge({
  status,
  className = "",
  title,
}: {
  status: string;
  className?: string;
  title?: string;
}) {
  return (
    <span
      className={`badge status-${status}${className ? ` ${className}` : ""}`}
      title={title}
    >
      <i />
      {statusLabels[status] || status}
    </span>
  );
}
export function Empty({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <Search size={28} />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  );
}
export function ErrorBox({ message }: { message: string }) {
  return message ? (
    <div className="error" role="alert">
      <AlertCircle size={18} />
      {message}
    </div>
  ) : null;
}
export function Submit({
  busy,
  disabled = false,
  children = "Salvar",
}: {
  busy: boolean;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <button
      type="submit"
      className="button primary"
      disabled={busy || disabled}
    >
      {busy ? <LoaderCircle className="spin" size={17} /> : <Check size={17} />}{" "}
      {children}
    </button>
  );
}
export function Panel({
  title,
  subtitle,
  onClose,
  children,
  wide = false,
  fit = false,
  minimized = false,
  onMinimize,
  onRestore,
  dockSubtitle,
  dockTarget,
  suspended = false,
  className = "",
  headAside,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  fit?: boolean;
  minimized?: boolean;
  onMinimize?: () => void;
  onRestore?: () => void;
  dockSubtitle?: string;
  dockTarget?: HTMLElement | null;
  suspended?: boolean;
  className?: string;
  headAside?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const closing = useRef(false);
  useEffect(() => {
    closing.current = minimized || suspended;
    if (minimized || suspended) ref.current?.close();
    else if (!ref.current?.open) {
      ref.current?.showModal();
      ref.current?.querySelector<HTMLElement>("[data-initial-focus]")?.focus({ preventScroll: true });
    }
    return () => {
      closing.current = true;
      ref.current?.close();
    };
  }, [minimized, suspended]);
  return (
    <>
      <dialog
        ref={ref}
        aria-label={title}
        className={`panel ${fit ? "fit" : ""} ${wide && !fit ? "wide" : ""} ${className}`}
        onCancel={(e) => {
          // File-input cancellation bubbles; it is not dismissal of the panel.
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          (onMinimize || onClose)();
        }}
        onClose={(e) => {
          if (e.target === e.currentTarget && !e.currentTarget.open && !closing.current && !minimized)
            onMinimize?.();
        }}
      >
        <header className={`panel-head${headAside ? " has-aside" : ""}`}>
          <div className="panel-head-title">
            <div className="panel-head-heading">
              <h2>{title}</h2>
              {headAside}
            </div>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <div className="detail-actions panel-head-actions">
            {onMinimize && (
              <button
                type="button"
                className="icon-button"
                aria-label="Minimizar agendamento"
                onClick={onMinimize}
              >
                <Minus />
              </button>
            )}
            <button
              type="button"
              className="icon-button"
              aria-label="Fechar painel"
              onClick={onClose}
            >
              <X />
            </button>
          </div>
        </header>
        {children}
      </dialog>
      {!suspended && minimized && onRestore && (
        <MinimizedDock
          title={title}
          subtitle={dockSubtitle}
          onRestore={onRestore}
          onClose={onClose}
          target={dockTarget}
        />
      )}
    </>
  );
}
function MinimizedDock({
  title,
  subtitle,
  onRestore,
  onClose,
  target,
}: {
  title: string;
  subtitle?: string;
  onRestore: () => void;
  onClose: () => void;
  target?: HTMLElement | null;
}) {
  const [position, setPosition] = useState<{
    left: number;
    top: number;
  } | null>(null);
  const origin = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const dock = (
    <div
      className="minimized-form"
      style={
        position
          ? {
              position: "fixed",
              left: position.left,
              top: position.top,
              right: "auto",
              bottom: "auto",
            }
          : undefined
      }
    >
      <button
        type="button"
        className="icon-button dock-drag"
        aria-label="Mover agendamento minimizado"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const r = e.currentTarget.parentElement!.getBoundingClientRect();
          origin.current = {
            x: e.clientX,
            y: e.clientY,
            left: r.left,
            top: r.top,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const o = origin.current;
          if (!o || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const r = e.currentTarget.parentElement!.getBoundingClientRect();
          setPosition({
            left: Math.max(
              8,
              Math.min(innerWidth - r.width - 8, o.left + e.clientX - o.x),
            ),
            top: Math.max(
              8,
              Math.min(innerHeight - r.height - 8, o.top + e.clientY - o.y),
            ),
          });
        }}
        onPointerUp={(e) => {
          origin.current = null;
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            e.currentTarget.releasePointerCapture(e.pointerId);
        }}
        onPointerCancel={() => {
          origin.current = null;
        }}
      >
        <GripVertical size={16} />
      </button>
      <button
        type="button"
        className="restore-form"
        aria-label="Restaurar agendamento"
        onClick={onRestore}
      >
        <strong>{title}</strong>
        <small>{subtitle || "Continuar preenchimento"}</small>
      </button>
      <button
        type="button"
        className="icon-button"
        aria-label="Fechar agendamento minimizado"
        onClick={onClose}
      >
        <X size={17} />
      </button>
    </div>
  );
  return target ? createPortal(dock, target) : dock;
}
export function Field({
  label,
  children,
  full = false,
  hint,
}: {
  label: string;
  children: ReactNode;
  full?: boolean;
  hint?: string;
}) {
  return (
    <label className={`field ${full ? "full" : ""}`}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function Signature({ onChange }: { onChange: (value: string) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const down = useRef(false);
  const [signed, setSigned] = useState(false);
  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return [
      ((e.clientX - rect.left) * 800) / rect.width,
      ((e.clientY - rect.top) * 240) / rect.height,
    ];
  }
  return (
    <div className="signature-pad">
      <div className="section-label">
        <span>
          <PenLine size={16} /> Assinatura do recebedor
        </span>
        <button
          type="button"
          className="text-button"
          onClick={() => {
            canvas.current?.getContext("2d")?.clearRect(0, 0, 800, 240);
            onChange("");
            setSigned(false);
          }}
        >
          <RotateCcw size={14} /> Limpar
        </button>
      </div>
      <div className="canvas-wrap">
        {!signed && (
          <span className="signature-placeholder">
            Assine com o mouse ou com o dedo
          </span>
        )}
        <canvas
          ref={canvas}
          width={800}
          height={240}
          aria-label="Área para assinatura"
          onPointerDown={(e) => {
            const ctx = canvas.current!.getContext("2d")!;
            const [x, y] = point(e);
            down.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.strokeStyle = "#13243a";
            ctx.lineWidth = 3;
            ctx.lineCap = "round";
            setSigned(true);
          }}
          onPointerMove={(e) => {
            if (!down.current) return;
            const [x, y] = point(e);
            const ctx = canvas.current!.getContext("2d")!;
            ctx.lineTo(x, y);
            ctx.stroke();
          }}
          onPointerUp={() => {
            down.current = false;
            onChange(canvas.current!.toDataURL("image/png"));
          }}
          onPointerCancel={() => {
            down.current = false;
          }}
        />
      </div>
    </div>
  );
}
