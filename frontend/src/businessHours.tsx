import { useEffect, useState, useRef, useId } from "react";
import { Clock, Plus, Trash2, X } from "lucide-react";
import type { BusinessHours } from "./types";
import {
  expandHours,
  groupHours,
  selectGroupDays,
  type HoursGroup,
} from "./hoursGroups";
import "./businessHours.css";

const days = [
  "Segunda",
  "Terça",
  "Quarta",
  "Quinta",
  "Sexta",
  "Sábado",
  "Domingo",
];
const minute = (text: string) =>
  Number(text.split(":")[0]) * 60 + Number(text.split(":")[1]);
export function hoursStatus(
  hours: BusinessHours,
  now = new Date(),
  onCallDays: number[] = [],
) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || "";
  const point =
    ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday")) *
      1440 +
    Number(get("hour")) * 60 +
    Number(get("minute"));
  for (const [day, rows] of Object.entries(hours))
    for (const row of rows) {
      let a = Number(day) * 1440 + minute(row.open),
        b = Number(day) * 1440 + minute(row.close);
      if (b < a) b += 1440;
      if (
        (a <= point && point < b) ||
        (a <= point + 10080 && point + 10080 < b)
      )
        return row.on_call ? "on-call" : "open";
    }
  return onCallDays.includes(Math.floor(point / 1440)) ? "on-call" : "closed";
}
export function BusinessHoursBadge({
  enabled,
  hours = {},
  onCallDays = [],
  note = "",
}: {
  enabled?: boolean;
  hours?: BusinessHours;
  onCallDays?: number[];
  note?: string;
}) {
  const [now, setNow] = useState(new Date());
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const id = useId();
  const nativePopover =
    typeof HTMLElement !== "undefined" &&
    "showPopover" in HTMLElement.prototype;
  function position() {
    if (!button.current || !popup.current) return;
    const anchor = button.current.getBoundingClientRect();
    const box = popup.current.getBoundingClientRect();
    const left = Math.max(
      12,
      Math.min(
        anchor.left + anchor.width / 2 - box.width / 2,
        innerWidth - box.width - 12,
      ),
    );
    const below = anchor.bottom + 8 + box.height <= innerHeight - 12;
    const top = Math.max(
      12,
      Math.min(
        below ? anchor.bottom + 8 : anchor.top - box.height - 8,
        innerHeight - box.height - 12,
      ),
    );
    popup.current.style.left = `${left}px`;
    popup.current.style.top = `${top}px`;
  }
  function close(restoreFocus = false) {
    if (nativePopover && popup.current?.matches(":popover-open"))
      popup.current.hidePopover();
    setOpen(false);
    if (restoreFocus) button.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, [enabled]);
  useEffect(() => {
    if (!open) return;
    position();
    const scroll = (event: Event) => {
      if (!popup.current?.contains(event.target as Node)) {
        const anchor = button.current?.getBoundingClientRect();
        if (anchor && (anchor.bottom < 0 || anchor.top > innerHeight)) close();
        else position();
      }
    };
    const outside = (event: PointerEvent) => {
      if (
        !popup.current?.contains(event.target as Node) &&
        !button.current?.contains(event.target as Node)
      )
        close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      }
    };
    window.addEventListener("resize", position);
    document.addEventListener("scroll", scroll, true);
    if (!nativePopover) document.addEventListener("pointerdown", outside);
    if (!nativePopover) document.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("resize", position);
      document.removeEventListener("scroll", scroll, true);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  if (!enabled) return null;
  const status = hoursStatus(hours, now, onCallDays),
    label = {
      open: "Aberto",
      "on-call": "Plantão disponível",
      closed: "Fechado",
    }[status];
  return (
    <span
      className={`business-hours ${status}`}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        ref={button}
        type="button"
        className="business-hours-trigger"
        title={`Funcionamento: ${label}`}
        aria-label={`Horários do cliente: ${label}`}
        aria-expanded={open}
        aria-controls={id}
        aria-haspopup="dialog"
        popoverTarget={nativePopover ? id : undefined}
        onClick={(event) => {
          event.preventDefault();
          if (open) close(true);
          else {
            popup.current?.showPopover?.();
            setOpen(true);
            position();
          }
        }}
      >
        <Clock size={11} />
      </button>
      <div
        id={id}
        ref={popup}
        popover={nativePopover ? "auto" : undefined}
        hidden={!nativePopover && !open}
        role="dialog"
        aria-label="Horários de funcionamento"
        className="business-hours-popover"
        onToggle={(event) =>
          setOpen((event.nativeEvent as ToggleEvent).newState === "open")
        }
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            close(true);
          }
        }}
      >
        <header>
          <div>
            <strong>Funcionamento do cliente</strong>
            <span className={`hours-current ${status}`}>
              {label}
              {status !== "on-call" && " agora"}
            </span>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Fechar horários"
            onClick={() => close(true)}
          >
            <X size={17} />
          </button>
        </header>
        <table>
          <tbody>
            {days.map((day, i) => (
              <tr key={day}>
                <th>{day}</th>
                <td>
                  {hours[i]?.length
                    ? hours[i].map((p, n) => (
                        <div key={n}>
                          {p.open} – {p.close}
                          {minute(p.close) < minute(p.open)
                            ? " (dia seguinte)"
                            : ""}
                          {p.on_call ? " · Plantão" : ""}
                          {n === hours[i].length - 1 &&
                            onCallDays.includes(i) &&
                            " — Plantão disponível"}
                        </div>
                      ))
                    : "Fechado"}
                  {!hours[i]?.length &&
                    onCallDays.includes(i) &&
                    " — Plantão disponível"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {note && <p className="business-hours-note">{note}</p>}
      </div>
    </span>
  );
}
export function BusinessHoursEditor({
  enabled,
  hours,
  onChange,
  company = false,
  onCallDays = [],
  onCallDaysChange,
  note = "",
  onNoteChange,
}: {
  enabled: boolean;
  hours: BusinessHours;
  onChange: (enabled: boolean, hours: BusinessHours) => void;
  company?: boolean;
  onCallDays?: number[];
  onCallDaysChange?: (days: number[]) => void;
  note?: string;
  onNoteChange?: (note: string) => void;
}) {
  const [groups, setGroups] = useState(() => groupHours(hours));
  const [showNote, setShowNote] = useState(!!note);
  const noteId = useId();
  const update = (next: HoursGroup[]) => {
    setGroups(next);
    onChange(enabled, expandHours(next));
  };
  const updatePeriods = (id: number, periods: BusinessHours[string]) =>
    update(
      groups.map((group) => (group.id === id ? { ...group, periods } : group)),
    );
  const nextId = () => Math.max(...groups.map((group) => group.id), -1) + 1;
  return (
    <section className="client-hours-editor field full">
      {!company && (
        <label className="checkbox-line">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => onChange(e.target.checked, hours)}
          />
          Mostrar horário de funcionamento deste cliente
        </label>
      )}
      {enabled && (
        <>
          <p className="muted">
            Configure os períodos uma vez e marque os dias com o mesmo horário.
            Cada dia usa um único horário. Dias sem horário ficam fechados. Use
            dois períodos para intervalo de almoço. Fechamento anterior à
            abertura indica o dia seguinte; para 24 horas use 00:00–24:00.
          </p>
          {groups.map((group, index) => (
            <fieldset className="business-hours-group" key={group.id}>
              <legend>Horário {index + 1}</legend>
              <div className="business-days-selection">
                {days.map((day, i) => (
                  <label className="checkbox-line" key={day}>
                    <input
                      type="checkbox"
                      checked={group.days.includes(i)}
                      aria-label={`Aplicar horário ${index + 1} em ${day}`}
                      onChange={(e) =>
                        update(
                          selectGroupDays(
                            groups,
                            group.id,
                            e.target.checked
                              ? [...group.days, i]
                              : group.days.filter((day) => day !== i),
                          ),
                        )
                      }
                    />
                    {day}
                  </label>
                ))}
              </div>
              <div className="business-hours-shortcuts">
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    update(selectGroupDays(groups, group.id, [0, 1, 2, 3, 4]))
                  }
                >
                  Segunda a sexta
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    update(
                      selectGroupDays(groups, group.id, [0, 1, 2, 3, 4, 5, 6]),
                    )
                  }
                >
                  Todos os dias
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    update(groups.filter((row) => row.id !== group.id))
                  }
                >
                  Remover horário
                </button>
              </div>
              {!group.days.length && (
                <small className="muted">
                  Selecione os dias que usam este horário. Ao selecionar um dia
                  já configurado, o horário anterior desse dia será substituído.
                </small>
              )}
              {group.periods.map((row, n) => (
                <div className="business-period" key={n}>
                  {(["open", "close"] as const).map((key) => (
                    <label key={key}>
                      {key === "open" ? "Abre" : "Fecha"}
                      <input
                        aria-label={`Horário ${index + 1} período ${n + 1} ${key === "open" ? "abre" : "fecha"}`}
                        placeholder="HH:MM"
                        pattern={
                          key === "close"
                            ? "([01][0-9]|2[0-3]):[0-5][0-9]|24:00"
                            : "([01][0-9]|2[0-3]):[0-5][0-9]"
                        }
                        required
                        value={row[key]}
                        onChange={(e) =>
                          updatePeriods(
                            group.id,
                            group.periods.map((p, k) =>
                              k === n ? { ...p, [key]: e.target.value } : p,
                            ),
                          )
                        }
                      />
                    </label>
                  ))}
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Remover período ${n + 1} do horário ${index + 1}`}
                    onClick={() =>
                      updatePeriods(
                        group.id,
                        group.periods.filter((_, k) => k !== n),
                      )
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="text-button"
                disabled={group.periods.length >= 8}
                onClick={() =>
                  updatePeriods(group.id, [
                    ...group.periods,
                    { open: "08:00", close: "18:00", on_call: false },
                  ])
                }
              >
                <Plus size={14} />
                Adicionar período
              </button>
              {!group.periods.length && (
                <small className="muted">
                  Fechado nos dias selecionados. Adicione um período para
                  definir a abertura.
                </small>
              )}
            </fieldset>
          ))}
          <button
            type="button"
            className="button secondary"
            onClick={() =>
              update([
                ...groups,
                {
                  id: nextId(),
                  days: [],
                  periods: [{ open: "08:00", close: "12:00", on_call: false }],
                },
              ])
            }
          >
            <Plus size={16} /> Adicionar horário diferente
          </button>
          <table
            className="business-hours-summary"
            aria-label="Resumo do funcionamento semanal"
          >
            {!company && (
              <caption>
                Marque os dias com plantão disponível, independentemente do
                horário de abertura.
              </caption>
            )}
            <tbody>
              {days.map((day, i) => (
                <tr key={day}>
                  <th>{day}</th>
                  <td>
                    {hours[i]?.length
                      ? hours[i]
                          .map(
                            (p) =>
                              `${p.open}–${p.close}${p.on_call ? " · Plantão" : ""}`,
                          )
                          .join(" / ")
                      : "Fechado"}
                  </td>
                  {!company && (
                    <td>
                      <label className="checkbox-line">
                        <input
                          type="checkbox"
                          aria-label={`Plantão disponível em ${day}`}
                          checked={onCallDays.includes(i)}
                          onChange={(event) =>
                            onCallDaysChange?.(
                              event.target.checked
                                ? [...onCallDays, i].sort((a, b) => a - b)
                                : onCallDays.filter((day) => day !== i),
                            )
                          }
                        />
                        — Plantão disponível
                      </label>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {!company && (
            <div className="business-hours-observation">
              <button
                type="button"
                className="text-button"
                aria-expanded={showNote}
                aria-controls={noteId}
                onClick={() => setShowNote(!showNote)}
              >
                {showNote
                  ? "Ocultar observação"
                  : note
                    ? "Editar observação"
                    : "Adicionar observação"}
              </button>
              <label hidden={!showNote} id={noteId}>
                Observação dos horários e plantão
                <textarea
                  aria-label="Observação dos horários e plantão"
                  value={note}
                  maxLength={1000}
                  rows={3}
                  placeholder="Ex.: plantão somente de madrugada"
                  onChange={(event) => onNoteChange?.(event.target.value)}
                />
                <small className="muted">
                  Exibida abaixo dos dias ao consultar o relógio de
                  funcionamento.
                </small>
              </label>
            </div>
          )}
        </>
      )}
    </section>
  );
}
