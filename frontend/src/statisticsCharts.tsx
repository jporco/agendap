import { useEffect, useRef, type CSSProperties } from "react";
import { ChevronRight } from "lucide-react";

export type ChartKind = "bars" | "columns" | "pie" | "lines";
export type Values = {
  id: number;
  totals: Record<string, number>;
  averages: Record<string, number | null>;
};
export type Period = { start: string; end: string; rows: Values[] };
type Series = {
  id: number;
  name: string;
  extra: boolean;
  value: number | null;
  color: string;
};
type PointSeries = { color: string; points: (number | null)[] };

const palette = [
  "#579ef1",
  "#2db99d",
  "#f39a52",
  "#ae88ed",
  "#e56f95",
  "#c5a643",
  "#449fae",
  "#91b25f",
  "#bf764b",
  "#aaa0f6",
];

export function displayIndicator(
  value: number | null | undefined,
  duration = false,
) {
  if (value == null) return "—";
  if (!duration) return value.toLocaleString("pt-BR");
  const minutes = Math.round(value);
  return minutes < 60
    ? `${minutes} min`
    : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

const shortDate = (date: string) =>
  date.slice(5).split("-").reverse().join("/");
const periodLabel = (period: Period) =>
  period.start === period.end
    ? shortDate(period.start)
    : `${shortDate(period.start)} a ${shortDate(period.end)}`;

function Trend({
  periods,
  series,
  duration,
  title,
}: {
  periods: Period[];
  series: PointSeries[];
  duration: boolean;
  title: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const draw = () => {
      const { width, height } = canvas.getBoundingClientRect();
      if (!width || !height) return;
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.scale(ratio, ratio);
      const theme = getComputedStyle(canvas);
      const start = 76,
        end = width - 22,
        baseline = height - 31,
        top = 14;
      const values = series.flatMap((row) => row.points);
      const max = Math.max(1, ...values.map((value) => value ?? 0));
      const ticks = max < 4 ? Math.ceil(max) : 4;
      const tickStep = Math.ceil(max / ticks);
      const y = (value: number) =>
        baseline - (value / (ticks * tickStep)) * (baseline - top);
      const x = (index: number) =>
        periods.length === 1
          ? (start + end) / 2
          : start + (index / Math.max(1, periods.length - 1)) * (end - start);
      ctx.font = `11px ${theme.fontFamily}`;
      ctx.textBaseline = "middle";
      ctx.textAlign = "right";
      ctx.fillStyle = theme.getPropertyValue("--muted");
      ctx.strokeStyle = theme.getPropertyValue("--line");
      for (let idx = 0; idx <= ticks; idx++) {
        const value = idx * tickStep;
        const lineY = y(value);
        ctx.beginPath();
        ctx.moveTo(start, lineY);
        ctx.lineTo(end, lineY);
        ctx.stroke();
        ctx.fillText(displayIndicator(value, duration), start - 8, lineY);
      }
      ctx.textAlign = "center";
      const labelCount = Math.min(periods.length, width < 450 ? 3 : 6);
      for (let tick = 0; tick < labelCount; tick++) {
        const index = Math.round(
          (tick * (periods.length - 1)) / Math.max(1, labelCount - 1),
        );
        ctx.fillText(shortDate(periods[index].start), x(index), baseline + 16);
      }
      for (const row of series) {
        ctx.strokeStyle = row.color;
        ctx.fillStyle = row.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        let previous = false;
        row.points.forEach((value, index) => {
          if (value == null) {
            previous = false;
            return;
          }
          if (previous) ctx.lineTo(x(index), y(value));
          else ctx.moveTo(x(index), y(value));
          previous = true;
        });
        ctx.stroke();
        row.points.forEach((value, index) => {
          if (value == null) return;
          ctx.beginPath();
          ctx.arc(
            x(index),
            y(value),
            periods.length <= 14 ? 3 : 2,
            0,
            2 * Math.PI,
          );
          ctx.fill();
        });
      }
    };
    const observer = new ResizeObserver(draw);
    const theme = new MutationObserver(draw);
    observer.observe(canvas);
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    draw();
    return () => {
      observer.disconnect();
      theme.disconnect();
    };
  }, [periods, series, duration]);
  return (
    <canvas
      ref={ref}
      className="statistics-trend"
      role="img"
      aria-label={`${title} ao longo do período`}
    />
  );
}

export function StatisticsChart({
  rows,
  periods,
  indicator,
  label,
  duration,
  average,
  chart,
  selected,
  onSelect,
}: {
  rows: (Values & { name: string; extra: boolean })[];
  periods: Period[];
  indicator: string;
  label: string;
  duration: boolean;
  average: boolean;
  chart: ChartKind;
  selected: number;
  onSelect: (id: number) => void;
}) {
  const valueFor = (row: Values | undefined) =>
    (average && duration ? row?.averages[indicator] : row?.totals[indicator]) ??
    null;
  const entries: Series[] = rows
    .map((row, index) => ({
      id: row.id,
      name: row.name,
      extra: row.extra,
      value: valueFor(row),
      color: palette[index % palette.length],
    }))
    .sort(
      (left, right) =>
        (right.value ?? -1) - (left.value ?? -1) ||
        left.name.localeCompare(right.name, "pt-BR"),
    );
  const maximum = Math.max(1, ...entries.map((row) => row.value ?? 0));
  const total = entries.reduce((sum, row) => sum + (row.value ?? 0), 0);
  const periodValues =
    chart === "lines"
      ? periods.map(
          (period) => new Map(period.rows.map((row) => [row.id, row])),
        )
      : [];
  const pointSeries = entries.map((row) => ({
    color: row.color,
    points: periodValues.map((values) => valueFor(values.get(row.id))),
  }));
  function pieBackground() {
    let offset = 0;
    const stops: string[] = [];
    for (const row of entries) {
      if (!row.value) continue;
      const next = offset + (100 * row.value) / total;
      stops.push(`${row.color} ${offset}% ${next}%`);
      offset = next;
    }
    return stops.length ? `conic-gradient(${stops.join(", ")})` : undefined;
  }
  const legend = () => (
    <div className="statistics-legend">
      {entries.map((row) => (
        <button
          key={row.id}
          type="button"
          aria-pressed={selected === row.id}
          onClick={() => onSelect(row.id)}
        >
          <i style={{ background: row.color }} aria-hidden="true" />
          <span>{row.name}</span>
          <strong>{displayIndicator(row.value, duration)}</strong>
        </button>
      ))}
    </div>
  );
  return (
    <section className="statistics-metric" aria-label={label}>
      <h3>{label}</h3>
      {chart === "bars" && (
        <div className="statistics-chart">
          {entries.map((row) => (
            <button
              type="button"
              key={row.id}
              onClick={() => onSelect(row.id)}
              className="statistics-row"
              aria-expanded={selected === row.id}
              aria-controls={
                selected === row.id ? "technician-statistics-detail" : undefined
              }
            >
              <span className="statistics-name">
                <strong>{row.name}</strong>
                {row.extra && <small>Extra</small>}
              </span>
              <span className="statistics-track" aria-hidden="true">
                <span
                  style={{ width: `${(100 * (row.value ?? 0)) / maximum}%` }}
                />
              </span>
              <span className="statistics-number">
                {displayIndicator(row.value, duration)}
              </span>
              <ChevronRight size={15} />
            </button>
          ))}
        </div>
      )}
      {chart === "columns" && (
        <div className="statistics-columns">
          {entries.map((row) => (
            <button
              type="button"
              key={row.id}
              onClick={() => onSelect(row.id)}
              aria-pressed={selected === row.id}
              title={`${row.name} · ${displayIndicator(row.value, duration)}`}
              style={
                {
                  "--column-value": `${(100 * (row.value ?? 0)) / maximum}%`,
                  "--column-color": row.color,
                } as CSSProperties
              }
            >
              <span>{displayIndicator(row.value, duration)}</span>
              <span className="statistics-column-track" aria-hidden="true">
                <i />
              </span>
              <strong>{row.name}</strong>
            </button>
          ))}
        </div>
      )}
      {chart === "pie" && (
        <div className="statistics-pie-layout">
          <div
            className="statistics-pie"
            style={{ background: pieBackground() }}
            aria-hidden="true"
          />
          <div>
            {!total && (
              <p className="muted">Sem valores para distribuir no período.</p>
            )}
            {legend()}
          </div>
        </div>
      )}
      {chart === "lines" && (
        <>
          <Trend
            periods={periods}
            series={pointSeries}
            duration={duration}
            title={label}
          />
          {legend()}
          <details className="statistics-trend-values">
            <summary>Valores por período</summary>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Período</th>
                    {entries.map((row) => (
                      <th scope="col" key={row.id}>
                        {row.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {periods.map((period, index) => (
                    <tr key={period.start}>
                      <th scope="row">{periodLabel(period)}</th>
                      {entries.map((row, seriesIndex) => (
                        <td key={row.id}>
                          {displayIndicator(
                            pointSeries[seriesIndex].points[index],
                            duration,
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
