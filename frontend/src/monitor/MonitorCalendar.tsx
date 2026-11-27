import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Panel, ErrorBox } from "../components";
import { dateKey } from "../api";
import { monitorApi } from "./api";
import "./calendar.css";
type Day = { date: string; available: boolean; free_slots: number };
export function MonitorCalendar({
  day,
  user,
  onSelect,
  onClose,
}: {
  day: string;
  user: number;
  onSelect: (day: string) => void;
  onClose: () => void;
}) {
  const [month, setMonth] = useState(day.slice(0, 7)),
    [cursor, setCursor] = useState(day),
    [data, setData] = useState<Day[] | null>(null),
    [error, setError] = useState("");
  const grid = useRef<HTMLDivElement>(null);
  const [year, part] = month.split("-").map(Number),
    first = new Date(year, part - 1, 1, 12),
    offset = (first.getDay() + 6) % 7,
    total = new Date(year, part, 0).getDate();
  useEffect(() => {
    let active = true;
    const controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), 10000);
    setData(null);
    setError("");
    monitorApi<{ days: Day[] }>(
      `/api/agenda-availability/?month=${month}&regular_only=1`,
      { signal: controller.signal },
    )
      .then((value) => {
        if (active) setData(value.days);
      })
      .catch(() => {
        if (active)
          setError(
            "Não foi possível consultar as vagas. As datas continuam disponíveis para visualização.",
          );
      })
      .finally(() => clearTimeout(timer));
    return () => {
      active = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [month, user]);
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      grid.current
        ?.querySelector<HTMLButtonElement>(`[data-date="${cursor}"]`)
        ?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, [cursor, month]);
  function moveMonth(delta: number) {
    const next = new Date(year, part - 1 + delta, 1, 12);
    setMonth(dateKey(next).slice(0, 7));
    setCursor(dateKey(next));
  }
  function keyboard(
    event: React.KeyboardEvent<HTMLButtonElement>,
    date: string,
  ) {
    let delta = 0;
    if (event.key === "ArrowLeft") delta = -1;
    if (event.key === "ArrowRight") delta = 1;
    if (event.key === "ArrowUp") delta = -7;
    if (event.key === "ArrowDown") delta = 7;
    if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      moveMonth(event.key === "PageUp" ? -1 : 1);
      return;
    }
    if (!delta) return;
    event.preventDefault();
    const next = new Date(date + "T12:00:00");
    next.setDate(next.getDate() + delta);
    const value = dateKey(next);
    setCursor(value);
    setMonth(value.slice(0, 7));
  }
  const cells = Array.from(
    { length: Math.ceil((offset + total) / 7) * 7 },
    (_, index) => index - offset + 1,
  );
  return (
    <Panel
      className="monitor-calendar-dialog"
      title="Calendário da agenda"
      subtitle="Disponibilidade dos técnicos regulares"
      onClose={onClose}
    >
      <div className="panel-body monitor-calendar">
        <div className="monitor-calendar-nav">
          <button
            className="icon-button"
            aria-label="Mês anterior"
            onClick={() => moveMonth(-1)}
          >
            <ChevronLeft size={18} />
          </button>
          <label>
            <span className="sr-only">Mês</span>
            <select
              aria-label="Mês"
              value={part}
              onChange={(event) => {
                const value = `${year}-${event.target.value.padStart(2, "0")}`;
                setMonth(value);
                setCursor(value + "-01");
              }}
            >
              {Array.from({ length: 12 }, (_, n) => (
                <option key={n} value={n + 1}>
                  {new Date(2026, n, 1).toLocaleDateString("pt-BR", {
                    month: "long",
                  })}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="sr-only">Ano</span>
            <select
              aria-label="Ano"
              value={year}
              onChange={(event) => {
                const value = `${event.target.value}-${String(part).padStart(2, "0")}`;
                setMonth(value);
                setCursor(value + "-01");
              }}
            >
              {Array.from({ length: 21 }, (_, n) => year - 10 + n)
                .filter((y) => y >= 1970 && y <= 2200)
                .map((y) => (
                  <option key={y}>{y}</option>
                ))}
            </select>
          </label>
          <button
            className="icon-button"
            aria-label="Próximo mês"
            onClick={() => moveMonth(1)}
          >
            <ChevronRight size={18} />
          </button>
        </div>
        <div className="calendar-feedback">
          <ErrorBox message={error} />
          <p className="calendar-state" aria-live="polite">
            {data
              ? `${first.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}`
              : error
                ? "Disponibilidade não confirmada"
                : "Consultando horários…"}
          </p>
        </div>
        <div
          ref={grid}
          className="monitor-calendar-grid"
          style={{ "--calendar-weeks": cells.length / 7 } as CSSProperties}
          role="grid"
          aria-label={first.toLocaleDateString("pt-BR", {
            month: "long",
            year: "numeric",
          })}
        >
          <div role="row" className="calendar-week">
            {["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"].map((label) => (
              <span role="columnheader" key={label}>
                {label}
              </span>
            ))}
          </div>
          {Array.from({ length: cells.length / 7 }, (_, week) => (
            <div className="calendar-week" role="row" key={week}>
              {cells.slice(week * 7, week * 7 + 7).map((n, index) => {
                const date = `${month}-${String(n).padStart(2, "0")}`,
                  value = data?.find((item) => item.date === date);
                return (
                  <div role="gridcell" key={index}>
                    {n > 0 && n <= total && (
                      <button
                        type="button"
                        data-date={date}
                        tabIndex={cursor === date ? 0 : -1}
                        className={`calendar-date${value ? (value.available ? " has-space" : " is-full") : ""}${date === day ? " is-selected" : ""}`}
                        aria-label={`${new Date(date + "T12:00:00").toLocaleDateString("pt-BR")}: ${value ? (value.available ? `${value.free_slots} horários livres` : "sem horários livres") : "disponibilidade não confirmada"}`}
                        aria-current={
                          date === dateKey(new Date()) ? "date" : undefined
                        }
                        onFocus={() => setCursor(date)}
                        onKeyDown={(event) => keyboard(event, date)}
                        onClick={() => onSelect(date)}
                      >
                        {n}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div className="calendar-legend">
          <span className="has-space">Horários livres</span>
          <span className="is-full">Sem horários livres</span>
        </div>
        <p className="calendar-help">
          As cores consideram expediente, atendimentos, reservas e folgas dos
          técnicos regulares. Selecione qualquer dia para consultar.
        </p>
      </div>
    </Panel>
  );
}
