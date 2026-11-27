import type { BusinessHours } from "./types";

export type HoursGroup = {
  id: number;
  days: number[];
  periods: BusinessHours[string];
};

export function groupHours(hours: BusinessHours): HoursGroup[] {
  const groups: HoursGroup[] = [];
  for (let day = 0; day < 7; day++) {
    const periods = hours[day] || [];
    if (!periods.length) continue;
    const matching = groups.find(
      (group) => JSON.stringify(group.periods) === JSON.stringify(periods),
    );
    if (matching) matching.days.push(day);
    else
      groups.push({
        id: day,
        days: [day],
        periods: periods.map((period) => ({ ...period })),
      });
  }
  return groups.length
    ? groups
    : [{ id: 0, days: [0, 1, 2, 3, 4], periods: [] }];
}

export function expandHours(groups: HoursGroup[]): BusinessHours {
  const hours: BusinessHours = {};
  for (const group of groups)
    for (const day of group.days)
      hours[day] = group.periods.map((period) => ({ ...period }));
  return hours;
}

// A day belongs to only one schedule. Assigning it moves it out of the others.
export function selectGroupDays(
  groups: HoursGroup[],
  id: number,
  days: number[],
): HoursGroup[] {
  return groups.map((group) =>
    group.id === id
      ? { ...group, days: [...days].sort((a, b) => a - b) }
      : { ...group, days: group.days.filter((day) => !days.includes(day)) },
  );
}
