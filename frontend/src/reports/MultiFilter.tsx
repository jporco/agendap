import { useState } from "react";
import { selectionSummary, type Dimension, type Selection } from "./filters";
import { PickerDialog } from "./PickerDialog";

const units: Record<
  Exclude<Dimension, "clients">,
  { one: string; many: string }
> = {
  services: { one: "serviço", many: "serviços" },
  technicians: { one: "técnico", many: "técnicos" },
  vehicles: { one: "carro", many: "carros" },
};

export function MultiFilter({
  dimension,
  label,
  start,
  end,
  status,
  value,
  onChange,
}: {
  dimension: Exclude<Dimension, "clients">;
  label: string;
  start: string;
  end: string;
  status: string;
  value: Selection;
  onChange: (value: Selection) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="field">
        <span>{label}</span>
        <button
          type="button"
          className="reports-picker-trigger"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          {selectionSummary(value, units[dimension])}
        </button>
        <small>
          Desmarcado = nenhum. Use Selecionar todos se quiser todos.
        </small>
      </div>
      {open && (
        <PickerDialog
          title={label}
          hint="Marque o que incluir no relatório. OK fecha e aplica."
          dimension={dimension}
          start={start}
          end={end}
          status={status}
          initial={value}
          onApply={(next) => {
            onChange(next);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
