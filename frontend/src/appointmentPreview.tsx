import { X } from "lucide-react";
import { QuotaBadge } from "./serviceQuotas";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { api, dateTime, money, statusLabels, time } from "./api";
import type { Appointment } from "./types";
import { hasScheduleShift, shiftedEndpoints } from "./displayInterval";
import { isAppointmentOverdue } from "./cardAppearance";
import { AddressLink, PhoneLink } from "./contactLinks";

export function AppointmentPreview({
  appointment,
  loadOnDemand = false,
  showChargedTotal = false,
  enabled,
  children,
  onPreviewHover,
}: {
  appointment: Appointment;
  loadOnDemand?: boolean;
  showChargedTotal?: boolean;
  enabled: boolean;
  children: (descriptionId?: string) => ReactNode;
  onPreviewHover?: (active: boolean) => void;
}) {
  const id = useId();
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [loaded, setLoaded] = useState<{ key: string; data: Appointment | null }>();
  const appointmentId = appointment.id;
  const previewKey = `${appointmentId}:${appointment.version}`;
  const currentPreview = loaded?.key === previewKey ? loaded : undefined;
  const detailsReady = !loadOnDemand || !!currentPreview?.data;
  const a = currentPreview?.data ?? appointment;
  const finalCharge = a.billing?.charged_total ?? a.billing?.total ?? a.price;
  const baseService = a.billing?.subtotal ?? a.price;
  const previewOpen = enabled && !!anchor;
  useEffect(() => {
    if (!loadOnDemand) return;
    if (!previewOpen) {
      setLoaded(undefined);
      return;
    }
    if (currentPreview?.data) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api<Appointment>(`/api/appointments/${appointmentId}/preview/`, {
        signal: controller.signal,
      }).then((data) => {
        if (!controller.signal.aborted) setLoaded({ key: previewKey, data });
      }).catch(() => {
        if (!controller.signal.aborted) setLoaded({ key: previewKey, data: null });
      });
    }, 150);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loadOnDemand, previewOpen, appointmentId, previewKey, currentPreview?.data]);
  const [position, setPosition] = useState({
    left: 0,
    top: 0,
    maxHeight: "calc(100dvh - 16px)",
  });
  const pressed = useRef(false);
  const popup = useRef<HTMLDivElement>(null);
  const closing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clear = () => clearTimeout(closing.current);
  const close = () => {
    clear();
    onPreviewHover?.(false);
    setAnchor(null);
  };
  const leave = () => {
    clear();
    closing.current = setTimeout(() => setAnchor(null), 180);
  };
  useEffect(() => () => clearTimeout(closing.current), []);
  useEffect(() => {
    if (!enabled) {
      clearTimeout(closing.current);
      setAnchor(null);
    }
  }, [enabled]);
  useEffect(() => {
    if (anchor) return () => onPreviewHover?.(false);
  }, [anchor, onPreviewHover]);
  useEffect(() => {
    if (!anchor) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    const scroll = (event: Event) => {
      if (!popup.current?.contains(event.target as Node)) close();
    };
    window.addEventListener("keydown", dismiss);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", scroll, true);
    return () => {
      window.removeEventListener("keydown", dismiss);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", scroll, true);
    };
  }, [anchor]);
  useLayoutEffect(() => {
    if (!anchor || !popup.current) return;
    const rect = popup.current.getBoundingClientRect();
    let left = Math.max(
      8,
      Math.min(anchor.left, window.innerWidth - rect.width - 8),
    );
    const below = anchor.bottom + 6;
    let top =
      below + rect.height <= window.innerHeight - 8
        ? below
        : Math.max(8, anchor.top - rect.height - 6);
    let maxHeight = window.innerHeight - 16;
    // Prefer the side, leaving the next appointment in this column reachable.
    if (anchor.right + rect.width + 14 <= window.innerWidth) {
      left = anchor.right + 6;
      top = Math.max(
        8,
        Math.min(anchor.top, window.innerHeight - rect.height - 8),
      );
    } else if (anchor.left - rect.width - 6 >= 8) {
      left = anchor.left - rect.width - 6;
      top = Math.max(
        8,
        Math.min(anchor.top, window.innerHeight - rect.height - 8),
      );
    } else {
      const aboveSpace = anchor.top - 14;
      const belowSpace = window.innerHeight - anchor.bottom - 14;
      const useBelow = belowSpace >= rect.height || belowSpace >= aboveSpace;
      maxHeight = Math.max(60, useBelow ? belowSpace : aboveSpace);
      top = useBelow
        ? below
        : Math.max(8, anchor.top - Math.min(rect.height, maxHeight) - 6);
    }
    setPosition({ left, top, maxHeight: `${maxHeight}px` });
  }, [anchor, a]);
  function show(element: HTMLElement) {
    if (!enabled || pressed.current) return;
    clear();
    if (anchor) return;
    const card = element.querySelector(".appointment");
    if (card) setAnchor(card.getBoundingClientRect());
  }
  const rows: [string, ReactNode][] = previewOpen && detailsReady ? [
    ["Serviço", a.service_name],
    [
      a.partner_names?.length ? "Técnicos" : "Técnico",
      [
        a.technician_name + (a.technician_is_extra ? " · extra" : ""),
        ...(a.partner_names || []),
      ]
        .filter(Boolean)
        .join(" · "),
    ],
    ["Endereço", <AddressLink address={a.client_address || ""} />],
    ...(a.client_phone
      ? [
          ["Telefone", <PhoneLink phone={a.client_phone} />] as [
            string,
            ReactNode,
          ],
        ]
      : []),
    ["Veículo", a.vehicle_name || "Sem veículo da empresa"],
    ["Agendado por", a.creator_name],
    ["O que deve ser feito", a.description || "Não informado"],
    ["Serviço realizado", a.resolution || "Ainda não informado"],
    ...(a.internal_notes
      ? [["Observações internas", a.internal_notes] as [string, ReactNode]]
      : []),
  ] : [];
  return (
    <div
      className="appointment-hover"
      onPointerOver={(event) => {
        if (event.pointerType !== "mouse" || event.buttons !== 0) return;
        if (
          (event.target as HTMLElement).closest(
            ".business-hours, .slot-time-control",
          )
        )
          close();
        else show(event.currentTarget);
      }}
      onPointerLeave={(event) => {
        // Touch leaves before its compatibility click. Do not reopen a preview
        // during the intervening focus/mouse events and intercept that click.
        if (event.pointerType === "mouse") pressed.current = false;
        leave();
      }}
      onFocus={(event) => {
        if (popup.current?.contains(event.target as Node)) {
          clear();
          return;
        }
        if ((event.target as HTMLElement).classList.contains("event-open"))
          show(event.currentTarget);
        else close();
      }}
      onBlur={leave}
      onPointerDownCapture={(event) => {
        if (popup.current?.contains(event.target as Node)) return;
        pressed.current = true;
        close();
      }}
      onPointerCancelCapture={() => {
        pressed.current = false;
      }}
      onClickCapture={(event) => {
        if (popup.current?.contains(event.target as Node)) return;
        pressed.current = false;
        close();
      }}
      onDragStartCapture={close}
      onDragEndCapture={() => {
        pressed.current = false;
      }}
    >
      {children(enabled && anchor ? id : undefined)}
      {enabled &&
        anchor &&
        createPortal(
          <div
            ref={popup}
            id={id}
            role="tooltip"
            aria-label={`Resumo do atendimento #${a.identifier || a.id}`}
            className={`appointment-preview status-${a.status}${isAppointmentOverdue(a) ? " overdue" : ""}${hasScheduleShift(a) ? " has-schedule-shift" : ""}`}
            style={position}
            onPointerEnter={() => {
              clear();
              onPreviewHover?.(true);
            }}
            onPointerLeave={() => {
              leave();
              onPreviewHover?.(false);
            }}
            onFocusCapture={clear}
          >
            <header>
              <button type="button" className="icon-button preview-close"
                aria-label="Fechar prévia do atendimento" title="Fechar prévia"
                onClick={(event) => {
                  event.stopPropagation();
                  close();
                }}>
                <X size={15} />
              </button>
              <strong>
                {a.client_code ? `${a.client_code} · ` : ""}
                {a.client_name}
                <QuotaBadge quota={a.quota} />
              </strong>
              <span>
                Atendimento #{a.identifier || String(a.id).padStart(5, "0")} ·{" "}
                {statusLabels[a.status] || a.status}
              </span>
              <span>
                A:{" "}
                <span
                  className={
                    shiftedEndpoints(a).start ? "time-shift" : undefined
                  }
                >
                  {dateTime(a.starts_at)}
                </span>{" "}
                –{" "}
                <span
                  className={shiftedEndpoints(a).end ? "time-shift" : undefined}
                >
                  {time(a.ends_at)}
                </span>{" "}
                ·{" "}
                {Math.round(
                  (Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60000,
                )}{" "}
                min
              </span>
              {isAppointmentOverdue(a) && (
                <span>
                  Atraso:{" "}
                  {Math.ceil((Date.now() - Date.parse(a.starts_at)) / 60000)}{" "}
                  min
                </span>
              )}
              {a.work_started_at && (
                <span>
                  R:{" "}
                  <span
                    className={
                      shiftedEndpoints(a).start ? "time-shift" : undefined
                    }
                  >
                    {dateTime(a.work_started_at)}
                  </span>{" "}
                  –{" "}
                  <span
                    className={
                      shiftedEndpoints(a).end ? "time-shift" : undefined
                    }
                  >
                    {a.completed_at ? dateTime(a.completed_at) : "em andamento"}
                  </span>{" "}
                  {detailsReady && <>· {a.service_minutes ?? 0} min</>}
                </span>
              )}
            </header>
            {!detailsReady && (
              <footer role="status">
                {currentPreview ? "Não foi possível carregar a prévia." : "Carregando prévia…"}
              </footer>
            )}
            {detailsReady && <><dl>
              {rows.map(([label, text]) => (
                <div
                  key={label}
                  className={
                    label === "Endereço" ||
                    label === "O que deve ser feito" ||
                    label === "Serviço realizado" ||
                    label === "Observações internas"
                      ? "stack"
                      : undefined
                  }
                >
                  <dt>{label}</dt>
                  <dd>{text}</dd>
                </div>
              ))}
            </dl>
            <footer>
              {showChargedTotal && (Number(finalCharge) > 0 || Number(baseService) > 0) ? (
                <>
                  <span className="preview-billing-value">Atendimento <strong>{money(baseService)}</strong></span>
                  <span className="preview-billing-value">
                    {a.billing?.estimated ? "Total previsto" : "Total cobrado"} <strong>{money(finalCharge)}</strong>
                  </span>
                  <span>{a.attachment_count || 0} foto(s)</span>
                </>
              ) : (
                <span>{money(a.billing?.total || a.price)} · {a.attachment_count || 0} foto(s)</span>
              )}
              {!!a.pending_attachment_count && (
                <span>
                  {a.pending_attachment_count} foto(s) aguardando envio
                </span>
              )}
              {!!a.sync_issues?.length && (
                <span>Pendência de sincronização — consulte o atendimento</span>
              )}
            </footer></>}
          </div>,
          document.body,
        )}
    </div>
  );
}
