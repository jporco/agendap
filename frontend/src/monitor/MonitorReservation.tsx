import type { Reservation } from "../calendarBlocks";
import { time } from "../api";
import { ReservationPreview } from "../reservationPreview";

export function MonitorReservation({
  row,
  now,
  onOpen,
}: {
  row: Reservation;
  now: number;
  onOpen: (row: Reservation) => void;
}) {
  const description =
    Array.from(row.note?.trim().replace(/\s+/g, " ") || "")
      .slice(0, 10)
      .join("")
      .trimEnd() || "—";
  const age = Math.max(
    0,
    Math.floor((now - Date.parse(row.created_at)) / 60000),
  );
  return (
    <ReservationPreview row={row}>
      {(descriptionId) => (
        <button
          type="button"
          className="monitor-hold"
          aria-describedby={descriptionId}
          onClick={() => onOpen(row)}
        >
          <span className="monitor-hold-range">
            <time>{time(row.starts_at)}</time>
            <strong>Reservado</strong>
            <time>{time(row.ends_at)}</time>
          </span>
          <span className="monitor-hold-meta">
            <span>
              {row.creator_name} - {description} -{" "}
              <time>{time(row.created_at)}</time> - <em>{age} min</em>
            </span>
          </span>
        </button>
      )}
    </ReservationPreview>
  );
}
