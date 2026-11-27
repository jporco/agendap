import { useEffect, useRef, useState } from "react";
import { api, send } from "./api";
import type { BookingDraft } from "./operations";

const IDLE_MS = 2 * 60 * 1000;
export function useBookingPresence(
  token: string,
  active: boolean,
  input: {
    technician: number;
    client: number;
    date: string;
    time: string;
    duration: number;
  },
) {
  const [rows, setRows] = useState<BookingDraft[]>([]),
    [error, setError] = useState("");
  const sequence = useRef(0);
  const latest = useRef(input);
  latest.current = input;
  const publishNow = useRef<() => void>(() => {});
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  function ordered<T>(action: () => Promise<T>): Promise<T> {
    const result = chain.current.then(action);
    chain.current = result.catch(() => {});
    return result;
  }
  useEffect(() => {
    const generation = ++sequence.current;
    let alive = true,
      published = false,
      busy = false,
      lastActivity = Date.now();
    const release = () => {
      if (!published) return;
      published = false;
      void ordered(() =>
        api("/api/booking-drafts/", {
          method: "DELETE",
          body: JSON.stringify({ token }),
          keepalive: true,
        }),
      ).catch(() => {});
    };
    const eligible = () =>
      active && !document.hidden && Date.now() - lastActivity < IDLE_MS;
    const publish = async () => {
      const input = latest.current;
      if (!eligible()) {
        release();
        setRows([]);
        return;
      }
      if (busy || !input.technician || !input.date || !input.time) return;
      const start = new Date(`${input.date}T${input.time}:00`),
        end = new Date(+start + input.duration * 60000);
      if (!Number.isFinite(+end)) return;
      busy = true;
      try {
        published = true;
        const list = await ordered(() =>
          send<BookingDraft[]>("/api/booking-drafts/", {
            token,
            technician: input.technician,
            client: input.client || null,
            starts_at: start.toISOString(),
            ends_at: end.toISOString(),
          }),
        );
        if (!alive || !eligible()) {
          // A newer payload of this same draft owns its lease now.
          if (sequence.current === generation) release();
          return;
        }
        setRows(
          list.filter(
            (r) =>
              r.technician === input.technician &&
              new Date(r.starts_at) < end &&
              new Date(r.ends_at) > start,
          ),
        );
        setError("");
      } catch {
        if (alive && eligible())
          setError(
            "Sinalização de edição indisponível. Horários serão conferidos ao salvar.",
          );
      } finally {
        busy = false;
      }
    };
    const activity = () => {
      lastActivity = Date.now();
      void publish();
    };
    publishNow.current = activity;
    const visibility = () => {
      if (document.hidden) release();
      else void publish();
    };
    // Renew at most on the regular heartbeat, not on every keystroke.
    const touch = () => {
      const idle = Date.now() - lastActivity >= IDLE_MS;
      lastActivity = Date.now();
      if (idle) void publish();
    };
    const timer = setInterval(() => void publish(), 7000);
    window.addEventListener("pagehide", release);
    document.addEventListener("visibilitychange", visibility);
    if (active) {
      window.addEventListener("pointerdown", touch);
      window.addEventListener("keydown", touch);
      window.addEventListener("input", touch);
      activity();
    }
    return () => {
      alive = false;
      clearInterval(timer);
      release();
      window.removeEventListener("pagehide", release);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
      window.removeEventListener("input", touch);
    };
  }, [token, active]);
  useEffect(
    () => publishNow.current(),
    [input.technician, input.client, input.date, input.time, input.duration],
  );
  return { rows, error };
}
