import type { Dispatch, SetStateAction } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Field } from "./components";
import type { Appointment } from "./types";

export type DraftExtra = {
  key: string;
  id?: number;
  label: string;
  amount: string;
  collected?: boolean;
};
export const existingExtras = (item?: Appointment): DraftExtra[] =>
  (item?.charges || []).map((charge) => ({
    ...charge,
    key: `existing-${charge.id}`,
  }));
export function extraChanges(
  rows: DraftExtra[],
  item: Appointment,
): Record<string, unknown>[] {
  return rows.flatMap<Record<string, unknown>>((charge) => {
    if (!charge.id)
      return [
        {
          request_id: charge.key,
          label: charge.label.trim(),
          amount: charge.amount,
        },
      ];
    const original = item.charges.find((row) => row.id === charge.id);
    return original &&
      (original.label !== charge.label.trim() ||
        Number(original.amount) !== Number(charge.amount))
      ? [{ id: charge.id, label: charge.label.trim(), amount: charge.amount }]
      : [];
  });
}
export function BookingExtras({
  rows,
  onChange,
  canAdd,
  canEdit,
  closed = false,
  frozen = false,
  showAdd = false,
}: {
  rows: DraftExtra[];
  onChange: Dispatch<SetStateAction<DraftExtra[]>>;
  canAdd: boolean;
  canEdit: boolean;
  closed?: boolean;
  frozen?: boolean;
  showAdd?: boolean;
}) {
  return (
    <div className="booking-extras full">
      {showAdd && canAdd && (
        <button
          type="button"
          className="text-button"
          disabled={frozen || rows.filter((row) => !row.id).length >= 40}
          onClick={() =>
            onChange((current) => [
              ...current,
              { key: crypto.randomUUID(), label: "", amount: "" },
            ])
          }
        >
          <Plus size={15} />
          Adicionar valor extra
        </button>
      )}
      {rows.map((charge, index) => {
        const disabled =
          frozen ||
          (charge.id ? !canEdit || (!!charge.collected && !closed) : !canAdd);
        return (
          <div className="booking-extra-row" key={charge.key}>
            <Field label={`Descrição do valor extra ${index + 1}`}>
              <input
                required
                maxLength={200}
                disabled={disabled}
                value={charge.label}
                placeholder="Ex.: peça ou material"
                onChange={(event) =>
                  onChange((current) =>
                    current.map((row) =>
                      row.key === charge.key
                        ? { ...row, label: event.target.value }
                        : row,
                    ),
                  )
                }
              />
            </Field>
            <Field label={`Valor extra ${index + 1} (R$)`}>
              <input
                required
                type="number"
                step="0.01"
                min="0.01"
                disabled={disabled}
                value={charge.amount}
                onChange={(event) =>
                  onChange((current) =>
                    current.map((row) =>
                      row.key === charge.key
                        ? { ...row, amount: event.target.value }
                        : row,
                    ),
                  )
                }
              />
            </Field>
            {!charge.id ? (
              <button
                type="button"
                className="icon-button danger"
                title="Remover valor extra"
                aria-label={`Remover valor extra ${index + 1}`}
                disabled={frozen || !canAdd}
                onClick={() =>
                  onChange((current) =>
                    current.filter((row) => row.key !== charge.key),
                  )
                }
              >
                <Trash2 size={15} />
              </button>
            ) : (
              <small className="booking-extra-state">
                {charge.collected ? "Recebido" : "A cobrar"}
              </small>
            )}
          </div>
        );
      })}
      {!closed && rows.some((row) => row.collected) && (
        <p className="muted">
          Valores já recebidos são preservados. A confirmação de recebimento
          continua na aba Valores.
        </p>
      )}
    </div>
  );
}
