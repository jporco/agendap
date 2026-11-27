import { useEffect, useRef, useState } from "react";
import { MapPin, Phone } from "lucide-react";
import { mapsUrl, phoneActions } from "./placeLinks";
import "./placeLinks.css";

export function AddressLink({ address }: { address: string }) {
  const url = mapsUrl(address);
  return (
    <p className="detail-address">
      <MapPin size={16} />
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer">
          {address}
        </a>
      ) : (
        "Endereço não informado"
      )}
    </p>
  );
}

export function PhoneLink({ phone }: { phone: string }) {
  const actions = phoneActions(phone);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(""), 1400);
    return () => window.clearTimeout(timer);
  }, [copied]);
  if (!phone.trim() || !actions.length) return null;
  const numbers = [
    ...new Map(
      actions
        .filter((action) => action.key.startsWith("tel-"))
        .map((action) => {
          const digits = action.key.slice(4);
          const local = digits.startsWith("55") ? `+${digits}` : digits;
          const label = action.label.includes(" · ")
            ? action.label.split(" · ").slice(1).join(" · ")
            : phone;
          return [digits, { label, local }] as const;
        }),
    ).values(),
  ];
  return (
    <div className="detail-phone" ref={box}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Phone size={16} />
        <span>{phone}</span>
      </button>
      {open && (
        <span className="phone-actions">
          {actions.map((action) => (
            <a
              key={action.key}
              href={action.href}
              target={action.external ? "_blank" : undefined}
              rel={action.external ? "noopener noreferrer" : undefined}
              onClick={() => setOpen(false)}
            >
              {action.label}
            </a>
          ))}
          {numbers.map((number) => (
            <button
              key={`copy-${number.local}`}
              type="button"
              className="phone-copy"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(number.local);
                  setCopied(number.local);
                } catch {
                  setCopied("");
                }
              }}
            >
              {copied === number.local
                ? "Copiado"
                : numbers.length > 1
                  ? `Copiar · ${number.label}`
                  : "Copiar"}
            </button>
          ))}
        </span>
      )}
    </div>
  );
}
