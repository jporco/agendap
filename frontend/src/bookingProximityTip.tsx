import { useEffect, useState } from "react";
import { api, time } from "./api";

export type BookingProximityTip = {
  technician: number;
  technician_name: string;
  free_start: string;
  free_end: string;
  nearby_id: number;
  nearby_identifier: string;
  nearby_client: string;
  nearby_starts_at: string;
  distance: number;
};

type Payload = { status: string; tips: BookingProximityTip[] };

const EMPTY: BookingProximityTip[] = [];

function clock(iso: string) {
  const value = new Date(iso);
  if (!Number.isFinite(+value)) return "";
  return `${String(value.getHours()).padStart(2, "0")}:${String(value.getMinutes()).padStart(2, "0")}`;
}

export function useBookingProximityTips(params: {
  client: number;
  date: string;
  address: string;
  duration: number;
  exclude?: number;
  enabled: boolean;
}) {
  const key =
    params.enabled && params.client && params.date
      ? `${params.client}:${params.date}:${params.address}:${params.duration}:${params.exclude || 0}`
      : "";
  const [state, setState] = useState<{ key: string; tips: BookingProximityTip[] }>();
  useEffect(() => {
    if (!key) {
      setState(undefined);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const query = new URLSearchParams({
        client: String(params.client),
        date: params.date,
        duration: String(params.duration || 60),
        exclude: String(params.exclude || 0),
        address: params.address || "",
      });
      api<Payload>(`/api/booking-proximity/?${query}`, {
        signal: controller.signal,
      })
        .then((value) => {
          if (!controller.signal.aborted)
            setState({ key, tips: value.tips || [] });
        })
        .catch(() => {
          if (!controller.signal.aborted) setState({ key, tips: [] });
        });
    }, 280);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [
    key,
    params.client,
    params.date,
    params.address,
    params.duration,
    params.exclude,
  ]);
  return state?.key === key ? state.tips : EMPTY;
}

export function BookingProximityTips({
  tips,
  onApply,
}: {
  tips: BookingProximityTip[];
  onApply?: (tip: BookingProximityTip) => void;
}) {
  const [visible, setVisible] = useState(false);
  const [rows, setRows] = useState<BookingProximityTip[]>([]);
  useEffect(() => {
    if (tips.length) {
      setRows(tips);
      const show = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(show);
    }
    setVisible(false);
    const hide = window.setTimeout(() => setRows([]), 320);
    return () => clearTimeout(hide);
  }, [tips]);
  if (!rows.length) return null;
  return (
    <div
      className={`notice booking-proximity-tips${visible ? " is-visible" : ""}`}
      role="status"
    >
      <strong>Otimização de rota</strong>
      {rows.map((tip) => (
        <div key={`${tip.technician}-${tip.nearby_id}`}>
          <span>
            {tip.technician_name} tem horário livre {clock(tip.free_start)}–
            {clock(tip.free_end)} e já tem atendimento aberto perto deste local (
            {tip.distance} m · #{tip.nearby_identifier} · {tip.nearby_client} ·{" "}
            {time(tip.nearby_starts_at)}).
          </span>
          {onApply && (
            <button
              type="button"
              className="text-button"
              onClick={() => onApply(tip)}
            >
              Usar técnico e horário
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export { clock as proximityClock };
