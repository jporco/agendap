export type Holiday = {
  id: number;
  date: string;
  name: string;
  source: string;
  enabled: boolean;
};

export type HolidaySuggestion = {
  date: string;
  name: string;
  source: string;
  type?: string;
  applied: boolean;
  enabled: boolean | null;
  holiday_id: number | null;
};

export function holidayOnDay(holidays: Holiday[] | undefined, day: string) {
  const key = day.slice(0, 10);
  return (holidays || []).find((row) => row.enabled && row.date === key);
}

export function holidayWarnText(holiday: Holiday) {
  return `Este dia é feriado (${holiday.name}) e não terá expediente. Deseja realmente marcar neste dia?`;
}
