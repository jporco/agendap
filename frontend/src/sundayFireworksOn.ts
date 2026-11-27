export type DaySpan = { starts_at: string; ends_at: string };

export function fireworksScale(clientWidth: number, clientHeight: number) {
  return Math.max(0.85, Math.min(clientWidth, clientHeight) / 300);
}

export function fireworksBitmap(clientWidth: number, clientHeight: number, dpr = 1) {
  const scale = Math.min(2, Math.max(1, dpr || 1));
  return {
    scale,
    width: Math.max(1, Math.floor(clientWidth * scale)),
    height: Math.max(1, Math.floor(clientHeight * scale)),
  };
}

export function sundayFireworksOn(date: string, items: DaySpan[]) {
  const noon = new Date(`${date}T12:00:00`);
  if (Number.isNaN(noon.getTime()) || noon.getDay() !== 0) return false;
  const dayStart = new Date(`${date}T00:00:00`);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);
  return !items.some((item) => {
    const open = new Date(item.starts_at);
    const close = new Date(item.ends_at);
    return close > dayStart && open < dayEnd;
  });
}
