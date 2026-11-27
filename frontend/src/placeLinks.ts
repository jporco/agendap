export function mapsUrl(address: string) {
  const query = address.replace(/\s+/g, " ").trim();
  if (!query) return "";
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export type PhoneAction = {
  key: string;
  label: string;
  href: string;
  external: boolean;
};

function parts(raw: string) {
  const split = raw
    .split(/\s*(?:\/|\||;|,|\n|·+|\s+(?:e|ou)\s+)\s*/i)
    .map((part) => part.trim())
    .filter(Boolean);
  return split.length ? split : [raw.trim()];
}

function dial(raw: string): { e164: string; mobile: boolean } | null {
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (!digits) return null;
  if (/^0(800|300|500|900)/.test(digits) || digits.startsWith("400")) {
    return { e164: digits, mobile: false };
  }
  if (digits.startsWith("55") && (digits.length === 12 || digits.length === 13)) {
    digits = digits.slice(2);
  }
  if (digits.length === 10 || digits.length === 11) {
    return { e164: `55${digits}`, mobile: digits.length === 11 && digits[2] === "9" };
  }
  if (digits.length >= 3 && digits.length <= 15) return { e164: digits, mobile: false };
  return null;
}

export function phoneActions(raw: string): PhoneAction[] {
  const found = parts(raw)
    .map((part) => ({ part, dial: dial(part) }))
    .filter((item): item is { part: string; dial: { e164: string; mobile: boolean } } => !!item.dial);
  const many = found.length > 1;
  return found.flatMap(({ part, dial: number }) => {
    const suffix = many ? ` · ${part}` : "";
    const actions: PhoneAction[] = [];
    if (number.mobile) {
      actions.push({
        key: `whatsapp-${number.e164}`,
        label: `WhatsApp${suffix}`,
        href: `https://wa.me/${number.e164}`,
        external: true,
      });
    }
    const local = number.e164.startsWith("55") ? `+${number.e164}` : number.e164;
    actions.push({
      key: `tel-${number.e164}`,
      label: `Telefone${suffix}`,
      href: `tel:${local}`,
      external: false,
    });
    return actions;
  });
}
