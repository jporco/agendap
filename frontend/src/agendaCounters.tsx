import { useRef } from "react";
export type AgendaCounts = Record<
  "scheduled" | "open",
  { total: number; days: string[] }
>;
export const emptyCounts: AgendaCounts = {
  scheduled: { total: 0, days: [] },
  open: { total: 0, days: [] },
};
export function AgendaCounters({
  data,
  onDay,
}: {
  data: AgendaCounts;
  onDay: (day: string) => void;
}) {
  const cursor = useRef<Record<string, string>>({});
  return (
    <span className="agenda-nav-counts">
      {(["scheduled", "open"] as const).map(
        (kind) =>
          data[kind].total > 0 && (
            <button
              key={kind}
              type="button"
              className={`agenda-count is-${kind}`}
              aria-label={`${data[kind].total} atendimentos ${kind === "scheduled" ? "agendados ainda não iniciados" : "iniciados e em aberto"}; ir para o próximo dia`}
              title={`${kind === "scheduled" ? "Ainda não iniciados" : "Iniciados e em aberto"} · clique para alternar entre os dias`}
              onClick={() => {
                const days = data[kind].days;
                if (!days.length) return;
                const index = days.indexOf(cursor.current[kind]);
                const day = days[(index + 1) % days.length];
                cursor.current[kind] = day;
                onDay(day);
              }}
            >
              {data[kind].total > 99 ? "99+" : data[kind].total}
            </button>
          ),
      )}
    </span>
  );
}
