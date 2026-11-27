import type { ClientAddress } from "./types";
import type { ReactNode } from "react";

type Draft = { id?: string; label: string; address: string };

export function ClientExtraAddresses({
  rows,
  disabled,
  onChange,
  location,
}: {
  rows: Draft[];
  disabled?: boolean;
  onChange: (rows: Draft[]) => void;
  location?: (row: Draft) => ReactNode;
}) {
  return (
    <div className="extra-addresses full">
      <div className="form-section-title compact">
        <h4>Endereços adicionais</h4>
      </div>
      <p className="muted compact">
        Locais da agenda. O endereço principal da loja permanece separado.
      </p>
      {rows.map((row, index) => (
        <div className="extra-address-row" key={row.id || `new-${index}`}>
          <input
            aria-label={`Rótulo do endereço ${index + 1}`}
            placeholder="Rótulo"
            maxLength={80}
            disabled={disabled}
            value={row.label}
            onChange={(e) =>
              onChange(
                rows.map((item, i) =>
                  i === index ? { ...item, label: e.target.value } : item,
                ),
              )
            }
          />
          <input
            aria-label={`Endereço adicional ${index + 1}`}
            placeholder="Endereço completo"
            maxLength={500}
            disabled={disabled}
            value={row.address}
            onChange={(e) =>
              onChange(
                rows.map((item, i) =>
                  i === index ? { ...item, address: e.target.value } : item,
                ),
              )
            }
          />
          <button
            type="button"
            className="button secondary compact"
            disabled={disabled}
            onClick={() => onChange(rows.filter((_, i) => i !== index))}
          >
            Remover
          </button>
          {location?.(row)}
        </div>
      ))}
      <button
        type="button"
        className="button secondary compact"
        disabled={disabled || rows.length >= 20}
        onClick={() => onChange([...rows, { label: "", address: "" }])}
      >
        Adicionar endereço
      </button>
    </div>
  );
}

export function draftFromClient(
  rows: ClientAddress[] | undefined,
): Draft[] {
  return (rows || [])
    .filter((row) => row.source !== "primary")
    .map((row) => ({
      id: row.id,
      label: row.label || "",
      address: row.address || "",
    }));
}

export function payloadFromDraft(rows: Draft[]) {
  return rows
    .map((row) => ({
      ...(row.id ? { id: row.id } : {}),
      label: row.label.trim(),
      address: row.address.trim(),
    }))
    .filter((row) => row.address);
}
