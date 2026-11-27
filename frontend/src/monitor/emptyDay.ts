import { sundayFireworksOn, type DaySpan } from "../sundayFireworksOn";

export type MonitorEmpty = "holiday" | "sunday" | null;

/** Holiday empty wins; quiet Sunday next; otherwise show the board. */
export function monitorEmptyDay(
  day: string,
  holiday: string | null | undefined,
  dayBusy: boolean,
  spans: DaySpan[],
): MonitorEmpty {
  if (holiday && !dayBusy) return "holiday";
  if (sundayFireworksOn(day, spans)) return "sunday";
  return null;
}
