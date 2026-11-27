import { useState } from "react";
import { selectionSummary, type Selection } from "./filters";
import { PickerDialog } from "./PickerDialog";

const unit = { one: "cliente", many: "clientes" };

export function ClientFilter({
  start,
  end,
  status,
  value,
  onChange,
}: {
  start: string;
  end: string;
  status: string;
  value: Selection;
  onChange: (value: Selection) => void;
}) {
  const [open, setOpen] = useState(false);
  const filtering = !value.all || value.ids.length > 0;
  return (
    <>
      <div className="field">
        <span>Clientes</span>
        <div className="reports-client-row">
          <button
            type="button"
            className="reports-picker-trigger"
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setOpen(true)}
          >
            {filtering
              ? selectionSummary(value, unit, "Nenhum cliente")
              : "Selecionar clientes específicos"}
          </button>
          {filtering && (
            <button
              type="button"
              className="text-button"
              onClick={() => onChange({ all: true, ids: [] })}
            >
              Limpar
            </button>
          )}
        </div>
        <small>
          Sem filtro = todos do período. Só use o botão para restringir.
        </small>
      </div>
      {open && (
        <PickerDialog
          title="Clientes"
          hint="Busque e marque. Selecionar todos = mesmo que sem filtro. Vazio = nenhum."
          dimension="clients"
          start={start}
          end={end}
          status={status}
          initial={filtering ? value : { all: false, ids: [] }}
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
