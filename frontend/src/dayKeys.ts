import { dateKey } from "./api";

const ARROWS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
const FIELD =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="tablist"], [role="menu"], [role="listbox"]';

export function dayFromArrow(key: string, day: string, now = new Date()) {
  if (key === "ArrowUp" || key === "ArrowDown") return dateKey(now);
  const next = new Date(`${day}T12:00:00`);
  next.setDate(next.getDate() + (key === "ArrowRight" ? 1 : -1));
  return dateKey(next);
}

export function shiftAgendaPeriod(day: string, view: string, direction: number) {
  const next = new Date(`${day}T12:00:00`);
  if (view === "year") {
    next.setFullYear(next.getFullYear() + direction, 0, 1);
  } else if (view === "month") {
    const wantedDay = next.getDate();
    next.setMonth(next.getMonth() + direction, 1);
    const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
    next.setDate(Math.min(wantedDay, lastDay));
  } else {
    next.setDate(next.getDate() + direction * (view === "week" ? 7 : 1));
  }
  return dateKey(next);
}

export function arrowChangesDay(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.repeat ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.shiftKey ||
    !ARROWS.includes(event.key)
  )
    return false;
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest(FIELD)) return false;
  if (
    document.querySelector(
      "dialog[open], [role=menu], .notification-popover.expanded",
    )
  )
    return false;
  return !Array.from(
    document.querySelectorAll<HTMLElement>('[role="dialog"]'),
  ).some((el) => el.getClientRects().length > 0);
}
