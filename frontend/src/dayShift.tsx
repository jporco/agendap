import { useEffect, useRef, useState } from "react";
import { dateKey } from "./api";
import { dayWorkPeriods, shiftWindow, type Hours } from "./schedule";

export function EndClock({
  date,
  start,
  duration,
}: {
  date: string;
  start: string;
  duration: number;
}) {
  const begin = new Date(`${date}T${start}:00`);
  const end = new Date(begin.getTime() + duration * 60000);
  if (!Number.isFinite(end.getTime())) return null;
  const label = end.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
  const nextDay = dateKey(end) !== date;
  return (
    <p className="shift-end">
      Fim {label}
      {nextDay ? " (dia seguinte)" : ""}
    </p>
  );
}

export function DayShiftButtons({
  morning,
  afternoon,
  morningAvailable = true,
  afternoonAvailable = true,
  disabled,
  onToggle,
}: {
  morning: boolean;
  afternoon: boolean;
  morningAvailable?: boolean;
  afternoonAvailable?: boolean;
  disabled?: boolean;
  onToggle: (part: "morning" | "afternoon") => void;
}) {
  const parts: {
    part: "morning" | "afternoon";
    label: string;
    pressed: boolean;
  }[] = [];
  if (morningAvailable)
    parts.push({ part: "morning", label: "Manhã", pressed: morning });
  if (afternoonAvailable)
    parts.push({ part: "afternoon", label: "Tarde", pressed: afternoon });
  if (!parts.length) return null;
  return (
    <div className="day-shift">
      {parts.map(({ part, label, pressed }) => (
        <button
          key={part}
          type="button"
          aria-pressed={pressed}
          disabled={disabled}
          onClick={() => onToggle(part)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function useShiftSelection(
  date: string,
  initial: { start: string; duration: number },
  hours: Hours | null | undefined,
  onApply: (start: string, duration: number) => void,
) {
  const baseline = useRef(initial);
  const onApplyRef = useRef(onApply);
  onApplyRef.current = onApply;
  const seenDate = useRef(date);
  const [morning, setMorning] = useState(false);
  const [afternoon, setAfternoon] = useState(false);
  const [error, setError] = useState("");
  const periods = dayWorkPeriods(date, hours);
  const morningAvailable = periods.length > 0;
  const afternoonAvailable = periods.length > 1;
  function manual(start: string, duration: number) {
    const minutes = Math.max(1, duration);
    baseline.current = { start, duration: minutes };
    setMorning(false);
    setAfternoon(false);
    setError("");
    onApplyRef.current(start, minutes);
  }
  function disarm(start: string, duration: number) {
    baseline.current = { start, duration: Math.max(1, duration) };
    setMorning(false);
    setAfternoon(false);
    setError("");
  }
  function toggle(part: "morning" | "afternoon") {
    if (part === "morning" && !morningAvailable) return;
    if (part === "afternoon" && !afternoonAvailable) return;
    const nextMorning = part === "morning" ? !morning : morning;
    const nextAfternoon = part === "afternoon" ? !afternoon : afternoon;
    if (!nextMorning && !nextAfternoon) {
      setMorning(false);
      setAfternoon(false);
      setError("");
      onApplyRef.current(
        baseline.current.start,
        Math.max(1, baseline.current.duration),
      );
      return;
    }
    const window = shiftWindow(date, hours, nextMorning, nextAfternoon);
    if (!window) {
      setError(periods.length ? "" : "Sem expediente neste dia.");
      return;
    }
    setError("");
    setMorning(nextMorning);
    setAfternoon(nextAfternoon);
    onApplyRef.current(window.start, window.duration);
  }
  useEffect(() => {
    if (seenDate.current === date) return;
    seenDate.current = date;
    if (!morning && !afternoon) return;
    const nextMorning = morning && morningAvailable;
    const nextAfternoon = afternoon && afternoonAvailable;
    if (!nextMorning && !nextAfternoon) {
      setMorning(false);
      setAfternoon(false);
      setError(periods.length ? "" : "Sem expediente neste dia.");
      onApplyRef.current(
        baseline.current.start,
        Math.max(1, baseline.current.duration),
      );
      return;
    }
    const window = shiftWindow(date, hours, nextMorning, nextAfternoon);
    if (!window) {
      setMorning(false);
      setAfternoon(false);
      setError("Sem expediente neste dia.");
      onApplyRef.current(
        baseline.current.start,
        Math.max(1, baseline.current.duration),
      );
      return;
    }
    setError("");
    setMorning(nextMorning);
    setAfternoon(nextAfternoon);
    onApplyRef.current(window.start, window.duration);
  }, [
    date,
    hours,
    morning,
    afternoon,
    morningAvailable,
    afternoonAvailable,
    periods.length,
  ]);
  return {
    morning,
    afternoon,
    morningAvailable,
    afternoonAvailable,
    error,
    toggle,
    manual,
    disarm,
  };
}
