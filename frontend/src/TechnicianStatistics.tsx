import { useEffect, useRef, useState } from "react";
import {
  BarChart3,
  ChartNoAxesColumnIncreasing,
  ChevronDown,
  Download,
  LineChart,
  PieChart,
} from "lucide-react";
import { api, dateKey } from "./api";
import { ErrorBox } from "./components";
import { PageHeading } from "./App";
import {
  displayIndicator,
  StatisticsChart,
  type ChartKind,
  type Period,
  type Values,
} from "./statisticsCharts";
import "./technicianStatistics.css";

type Row = Values & {
  name: string;
  extra: boolean;
  unknown_city: number;
  late_count: number;
};
type Statistics = {
  rows: Row[];
  metrics: Record<string, [label: string, duration: boolean]>;
  series: Period[];
};
const dateLabel = (value: string) => value.split("-").reverse().join("/");
const chartStyles = [
  { id: "bars", label: "Barras", icon: BarChart3 },
  { id: "columns", label: "Colunas", icon: ChartNoAxesColumnIncreasing },
  { id: "pie", label: "Pizza", icon: PieChart },
  { id: "lines", label: "Linhas", icon: LineChart },
] satisfies { id: ChartKind; label: string; icon: typeof LineChart }[];

function StatisticsFilter({
  label,
  options,
  values,
  onChange,
  multiple,
  onMultipleChange,
  alwaysSelected = false,
  alignEnd = false,
}: {
  label: string;
  options: [id: string, name: string][];
  values: string[];
  onChange: (values: string[]) => void;
  multiple: boolean;
  onMultipleChange: (multiple: boolean) => void;
  alwaysSelected?: boolean;
  alignEnd?: boolean;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (ref.current?.open && !ref.current.contains(event.target as Node))
        ref.current.open = false;
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);
  const toggleLabel = `Multisseleção de ${label.toLowerCase()}`;
  return (
    <div className="statistics-filter" data-label={label}>
      {!multiple ? (
        <select
          aria-label={label}
          value={values[0] ?? ""}
          onChange={(event) =>
            onChange(event.target.value ? [event.target.value] : [])
          }
        >
          {!alwaysSelected && <option value="">Todos os técnicos</option>}
          {options.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      ) : (
        <details
          ref={ref}
          className={`statistics-multifilter${alignEnd ? " align-end" : ""}`}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !ref.current?.open) return;
            event.stopPropagation();
            ref.current.open = false;
            ref.current.querySelector("summary")?.focus();
          }}
        >
          <summary aria-label={label}>
            <span>{label}</span>
            <small>{values.length || "Todos"}</small>
            <ChevronDown size={14} aria-hidden="true" />
          </summary>
          <div className="statistics-checklist" role="group" aria-label={label}>
            {!alwaysSelected && !!values.length && (
              <button
                type="button"
                className="text-button"
                onClick={() => onChange([])}
              >
                Mostrar todos
              </button>
            )}
            {options.map(([id, name]) => (
              <label key={id}>
                <input
                  type="checkbox"
                  checked={values.includes(id)}
                  disabled={
                    alwaysSelected && values.length === 1 && values.includes(id)
                  }
                  onChange={(event) =>
                    onChange(
                      event.target.checked
                        ? [...values, id]
                        : values.filter((value) => value !== id),
                    )
                  }
                />
                {name}
              </label>
            ))}
          </div>
        </details>
      )}
      <label className="statistics-multiple-toggle" title={toggleLabel}>
        <input
          type="checkbox"
          aria-label={toggleLabel}
          checked={multiple}
          onChange={(event) => {
            const checked = event.target.checked;
            onMultipleChange(checked);
            if (!checked && values.length > 1) onChange(values.slice(0, 1));
          }}
        />
        <span>Vários</span>
      </label>
    </div>
  );
}

export default function TechnicianStatistics({
  canExport,
  directory,
}: {
  canExport: boolean;
  directory: {
    id: number;
    name: string;
    is_technician: boolean;
    is_extra_technician: boolean;
  }[];
}) {
  const today = dateKey(new Date());
  const [start, setStart] = useState(today.slice(0, 7) + "-01");
  const [end, setEnd] = useState(today);
  const [group, setGroup] = useState("regular");
  const [technicians, setTechnicians] = useState<string[]>([]);
  const [indicators, setIndicators] = useState(["completed"]);
  const [multiTechnicians, setMultiTechnicians] = useState(false);
  const [multiIndicators, setMultiIndicators] = useState(false);
  const [chart, setChart] = useState<ChartKind>("bars");
  const [average, setAverage] = useState(false);
  const [detail, setDetail] = useState(0);
  const [result, setResult] = useState<{ key: string; data: Statistics }>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const filters = new URLSearchParams({ start, end, group });
  for (const id of technicians) filters.append("technician", id);
  const filterKey = filters.toString();
  const data = result?.key === filterKey ? result.data : undefined;
  const hasSeries = !!data?.series.length;
  if (chart === "lines" || hasSeries) filters.set("series", "1");
  const query = filters.toString();
  useEffect(() => {
    if (!start || !end) return;
    const controller = new AbortController();
    setError("");
    setLoading(true);
    api<Statistics>(`/api/technician-statistics/?${query}`, {
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted) setResult({ key: filterKey, data });
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, filterKey, start, end, attempt]);
  const rows = data?.rows ?? [];
  const picked = rows.find((row) => row.id === detail);
  const completed = rows.reduce(
    (total, row) => total + row.totals.completed,
    0,
  );
  const hasDuration = indicators.some((id) => data?.metrics[id]?.[1]);
  const averageBasis: Record<string, string> = {
    available: "horas por dia com expediente configurado, incluindo sábados",
    unused:
      "horas ociosas por dia (expediente menos atendimento e deslocamento), incluindo sábados",
    work: "tempo no local por atendimento, sem deslocamento",
    overtime:
      "tempo no local fora do expediente por atendimento (base para liberar horas extras)",
    travel: "tempo de deslocamento por atendimento com trajeto registrado",
    busy: "atendimento mais deslocamento por OS com horário registrado",
    late: "atraso por atendimento com horário registrado",
    gaps: "tempo por intervalo entre atendimentos",
    leave: "horas por dia com folga registrada",
    vacation: "horas por dia de férias",
    city_work: "tempo por atendimento na cidade com horário registrado",
    outside_work: "tempo por atendimento fora da cidade com horário registrado",
  };
  const exportQuery = new URLSearchParams(query);
  if (chart !== "lines") exportQuery.delete("series");
  exportQuery.set("format_pdf", "1");
  exportQuery.set("chart", chart);
  exportQuery.set("mode", average ? "average" : "total");
  exportQuery.set("detail", String(picked?.id || 0));
  for (const id of indicators) exportQuery.append("metric", id);
  function setPeriod(weekly: boolean) {
    const first = new Date(today + "T12:00:00");
    if (weekly) first.setDate(first.getDate() - ((first.getDay() + 6) % 7));
    else first.setDate(1);
    setStart(dateKey(first));
    setEnd(today);
  }
  return (
    <div className="technician-statistics">
      <PageHeading
        eyebrow="OPERAÇÃO"
        title="Estatísticas"
        text="Atendimentos, disponibilidade e deslocamento por técnico."
      >
        {canExport && data && (chart !== "lines" || hasSeries) && (
          <a
            className="button secondary"
            href={`/api/technician-statistics/?${exportQuery}`}
          >
            <Download size={16} /> Exportar PDF
          </a>
        )}
      </PageHeading>
      <div className="statistics-controls">
        <div className="segmented" aria-label="Período rápido">
          <button type="button" onClick={() => setPeriod(false)}>
            Mês atual
          </button>
          <button type="button" onClick={() => setPeriod(true)}>
            Semana atual
          </button>
        </div>
        <label>
          De
          <input
            aria-label="De"
            type="date"
            value={start}
            onChange={(event) => setStart(event.target.value)}
          />
        </label>
        <label>
          Até
          <input
            aria-label="Até"
            type="date"
            value={end}
            onChange={(event) => setEnd(event.target.value)}
          />
        </label>
        <label>
          Equipe
          <select
            value={group}
            onChange={(event) => {
              setGroup(event.target.value);
              setTechnicians([]);
            }}
          >
            <option value="">Todos</option>
            <option value="regular">Regulares</option>
            <option value="extras">Extras</option>
          </select>
        </label>
        <StatisticsFilter
          label="Técnicos"
          multiple={multiTechnicians}
          onMultipleChange={setMultiTechnicians}
          options={directory
            .filter(
              (tech) =>
                tech.is_technician &&
                (!group || tech.is_extra_technician === (group === "extras")),
            )
            .map((tech) => [String(tech.id), tech.name])}
          values={technicians}
          onChange={setTechnicians}
        />
      </div>
      <ErrorBox message={error} />
      {error && (
        <button
          type="button"
          className="text-button"
          onClick={() => setAttempt((n) => n + 1)}
        >
          Tentar novamente
        </button>
      )}
      {loading && !data && (
        <p className="muted" role="status">
          Carregando indicadores…
        </p>
      )}
      {data && (
        <section
          className="statistics-ranking"
          aria-label="Ranking de técnicos"
        >
          <header>
            <div>
              <h2>{completed} participações concluídas</h2>
              <p className="muted">
                {dateLabel(start)} a {dateLabel(end)} · {rows.length} técnicos
              </p>
            </div>
            <div className="statistics-chart-controls">
              <StatisticsFilter
                label="Indicadores"
                multiple={multiIndicators}
                onMultipleChange={setMultiIndicators}
                alwaysSelected
                alignEnd
                options={Object.entries(data.metrics).map(([key, [label]]) => [
                  key,
                  label,
                ])}
                values={indicators}
                onChange={setIndicators}
              />
              <div
                className="segmented statistics-chart-kind"
                aria-label="Tipo de gráfico"
              >
                {chartStyles.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    className={chart === id ? "active" : ""}
                    title={label}
                    aria-label={label}
                    aria-pressed={chart === id}
                    onClick={() => setChart(id)}
                  >
                    <Icon size={15} /> <span>{label}</span>
                  </button>
                ))}
              </div>
              <div className="segmented" aria-label="Agregação">
                <button
                  type="button"
                  className={!average ? "active" : ""}
                  aria-pressed={!average}
                  onClick={() => setAverage(false)}
                >
                  Total
                </button>
                <button
                  type="button"
                  className={average ? "active" : ""}
                  aria-pressed={average}
                  disabled={!hasDuration && !picked}
                  onClick={() => setAverage(true)}
                >
                  Média
                </button>
              </div>
            </div>
          </header>
          {!rows.length ? (
            <p className="muted">Nenhum técnico corresponde aos filtros.</p>
          ) : chart === "lines" && !hasSeries ? (
            loading && (
              <p className="muted" role="status">
                Carregando valores por período…
              </p>
            )
          ) : (
            <div className="statistics-metrics">
              {indicators.map((indicator) => {
                const [label, duration] = data.metrics[indicator];
                return (
                  <StatisticsChart
                    key={indicator}
                    rows={rows}
                    periods={data.series}
                    indicator={indicator}
                    label={label}
                    duration={duration}
                    average={average}
                    chart={chart}
                    selected={picked?.id ?? 0}
                    onSelect={(id) => setDetail(picked?.id === id ? 0 : id)}
                  />
                );
              })}
            </div>
          )}
          {picked && (
            <section
              className="statistics-detail"
              id="technician-statistics-detail"
            >
              <h3>{picked.name}</h3>
              <div className="statistics-detail-groups">
                {[
                  {title: "Atendimentos e tempos", keys: ["completed", "work", "overtime", "travel", "busy", "available", "unused", "leave", "vacation", "gaps", "late", "late_count"]},
                  {title: "Uso de veículo", keys: ["car", "no_car"]},
                  {title: "Localização", keys: ["city", "outside", "city_work", "outside_work", "unknown_city"]},
                ].map(group => (
                  <section key={group.title}>
                    <h4>{group.title}</h4>
                    <dl>{group.keys.map(key => {
                      const [label, timeMetric] = data.metrics[key] ?? [key === "late_count" ? "Inícios com atraso" : "Sem cidade identificada", false];
                      const value = key === "late_count" ? picked.late_count : key === "unknown_city" ? picked.unknown_city
                        : (average && timeMetric ? picked.averages : picked.totals)[key];
                      return <div key={key}><dt>{label}</dt><dd>{displayIndicator(value, timeMetric)}</dd></div>;
                    })}</dl>
                  </section>
                ))}
              </div>
              <p className="statistics-note muted">
                Tempo em atendimento = só no local, dentro do expediente.
                Horas extras = atendimento no local fora do expediente
                (antes, depois ou no intervalo). Deslocamento entra em
                “Tempo em deslocamento” e em “Atendimento + deslocamento”. O
                tempo disponível sem execução já desconta atendimento e
                deslocamento.
              </p>
            </section>
          )}
          {average && hasDuration && <p className="statistics-note muted">
            {indicators.filter(id => data.metrics[id]?.[1]).map(id => `${data.metrics[id][0]}: ${averageBasis[id]}.`).join(" ")}
          </p>}
        </section>
      )}
    </div>
  );
}
