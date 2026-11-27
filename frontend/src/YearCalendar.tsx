import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { searchText } from "./searchText";
import { api } from "./api";

type Mark = [day: string, technician: number, total: number, completed: number];
const monthName = new Intl.DateTimeFormat("pt-BR", { month: "long" });

export function YearCalendar({
  year, search, tech, team, status, refresh, technicians, onMonth,
}: {
  year: number;
  search: string;
  tech: string;
  team: string;
  status: string;
  refresh: Date | null;
  technicians: { id: number; color: string }[];
  onMonth: (date: string) => void;
}) {
  const grid = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = grid.current;
    const panel = element?.parentElement;
    if (!element || !panel) return;
    const calendarFooter = panel.querySelector(".calendar-footer");
    const pageFooter = element.closest(".app-shell")?.querySelector(".app-footer");
    const main = element.closest("main");
    const fit = () => {
      const rect = element.getBoundingClientRect();
      const width = element.clientWidth;
      const months = element.childElementCount;
      if (!width || !months) return;
      const scale = rect.width / width || 1;
      const footers = (calendarFooter?.getBoundingClientRect().height ?? 0)
        + (pageFooter?.getBoundingClientRect().height ?? 0);
      const bottomPadding = main ? parseFloat(getComputedStyle(main).paddingBottom) : 0;
      const available = (window.innerHeight - rect.top - window.scrollY - footers) / scale
        - bottomPadding - 4;
      const columnsThatFit = (minimumWidth: number) =>
        [6, 5, 4, 3, 2, 1].filter((count) => count <= months && (count !== 5 || months < 12)
          && width >= count * minimumWidth + (count - 1) * 8 + 16);
      const preferred = columnsThatFit(220)[0] ?? 1;
      const compact = columnsThatFit(138).filter((count) => count > preferred);
      const heightFor = (count: number) => {
        const rows = Math.ceil(months / count);
        return Math.floor(((available - 16 - (rows - 1) * 8) / rows - 58) / 6);
      };
      const columns = [preferred, ...compact].find((count) => heightFor(count) >= 18)
        ?? compact[0] ?? preferred;
      element.style.setProperty("--year-columns", String(columns));
      element.style.setProperty("--year-day-height", `${Math.max(18, Math.min(27, heightFor(columns)))}px`);
    };
    const observer = new ResizeObserver(fit);
    observer.observe(panel);
    const monthsObserver = new MutationObserver(fit);
    monthsObserver.observe(element, { childList: true });
    if (pageFooter) observer.observe(pageFooter);
    window.addEventListener("resize", fit);
    fit();
    return () => {
      observer.disconnect();
      monthsObserver.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, []);
  const query = new URLSearchParams({
    year: String(year), q: search.trim().slice(0, 200), technician: tech, team, status,
  }).toString();
  const [result, setResult] = useState<{ query: string; marks: Mark[]; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api<Mark[]>(`/api/appointments/year-overview/?${query}`, { signal: controller.signal }).then(
        (marks) => { if (!controller.signal.aborted) setResult({ query, marks }); },
        (error: Error) => { if (!controller.signal.aborted) setResult({ query, marks: [], error: error.message }); },
      );
    }, search.trim() ? 250 : 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [query, refresh, search]);
  const current = result?.query === query ? result : undefined;
  const hasFilters = Boolean(searchText(search) || tech || team || status);
  const days = new Map<string, Mark[]>();
  const monthTotals = new Map<string, number>();
  for (const mark of current?.marks ?? []) {
    const month = mark[0].slice(0, 7);
    monthTotals.set(month, (monthTotals.get(month) ?? 0) + mark[2]);
    const entries = days.get(mark[0]);
    if (entries) entries.push(mark);
    else days.set(mark[0], [mark]);
  }
  const colors = new Map(technicians.map(({ id, color }) => [id, color]));
  return (
    <>
      {!current && <p className="year-feedback" role="status">Carregando ano…</p>}
      {current?.error && <p className="year-feedback" role="alert">{current.error}</p>}
      {current && !current.error && current.marks.length === 0 &&
        <p className="year-feedback" role="status">Nenhum atendimento encontrado no ano.</p>}
      <div className="year-calendar" ref={grid}>
        {Array.from({ length: 12 }, (_, month) => {
          const prefix = `${year}-${String(month + 1).padStart(2, "0")}`;
          const monthTotal = monthTotals.get(prefix) ?? 0;
          if (hasFilters && monthTotal === 0) return null;
          const first = new Date(year, month, 1);
          const padding = (first.getDay() + 6) % 7;
          return (
            <button key={month} type="button" className="year-month"
              onClick={() => onMonth(`${prefix}-01`)}>
              <strong>
                {monthName.format(first)}
                {current && !current.error && <span className="year-month-total"> ({monthTotal})</span>}
              </strong>
              <span className="year-days">
                {["S", "T", "Q", "Q", "S", "S", "D"].map((label, index) =>
                  <small key={index} aria-hidden="true">{label}</small>)}
                {Array.from({ length: padding }, (_, index) => <span key={`p${index}`} />)}
                {Array.from({ length: new Date(year, month + 1, 0).getDate() }, (_, index) => {
                  const day = index + 1;
                  const marks = days.get(`${prefix}-${String(day).padStart(2, "0")}`) ?? [];
                  const completed = marks.reduce((sum, row) => sum + row[3], 0);
                  const total = marks.reduce((sum, row) => sum + row[2], 0);
                  return (
                    <span key={day} className="year-day" title={`${day}/${month + 1} · ${completed} concluídos de ${total} atendimentos`}>
                      <span className={hasFilters && total > 0 ? "year-day-number is-match" : "year-day-number"}>{day}</span>
                      <span className="year-marks" aria-hidden="true">
                        {marks.map(([, id]) => <i key={id} style={{ backgroundColor: colors.get(id) }} />)}
                      </span>
                    </span>
                  );
                })}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}
