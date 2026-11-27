// One line on the card. The column width decides the cutoff.
export function cardText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function clipText(value: string, max = 20) {
  const text = cardText(value);
  if (text.length <= max) return text;
  return `${text.slice(0, max)}...`;
}

// Month keeps the full line; the cell width ellipsizes it. Week and day keep the cap.
export function agendaClientLabel(code: string, name: string, clip: boolean) {
  const head = code ? `${code} · ` : "";
  return `${head}${clip ? clipText(name) : cardText(name)}`;
}
