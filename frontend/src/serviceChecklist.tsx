import { Field } from "./components";
import "./serviceChecklist.css";

export type ChecklistItem = { id: string; label: string; required: boolean };

function itemId() {
  return "item_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function ServiceChecklist({
  mode,
  items,
  onMode,
  onItems,
}: {
  mode: string;
  items: ChecklistItem[];
  onMode: (mode: string) => void;
  onItems: (items: ChecklistItem[]) => void;
}) {
  const custom = mode === "custom";
  return (
    <section className="service-checklist">
      <h3>Checklist deste serviço</h3>
      <Field label="Perguntas ao encerrar" full>
        <select
          aria-label="Checklist do serviço"
          value={custom ? "custom" : "default"}
          onChange={(e) => onMode(e.target.value)}
        >
          <option value="default">Usar padrão do sistema</option>
          <option value="custom">Personalizar checklist</option>
        </select>
      </Field>
      {custom ? (
        <>
          {items.length === 0 ? (
            <p className="form-note">
              Nenhuma pergunta. O técnico encerra sem checklist.
            </p>
          ) : (
            <p className="form-note">
              Obrigatório exige Sim. Todos exigem resposta.
            </p>
          )}
          {items.map((item, i) => (
            <div className="checklist-row" key={item.id}>
              <Field label={`Pergunta ${i + 1}`}>
                <input
                  required
                  maxLength={200}
                  aria-label={`Pergunta ${i + 1}`}
                  value={item.label}
                  onChange={(e) =>
                    onItems(
                      items.map((row, n) =>
                        n === i ? { ...row, label: e.target.value } : row,
                      ),
                    )
                  }
                />
              </Field>
              <label className="checkbox-line">
                <input
                  type="checkbox"
                  checked={item.required}
                  onChange={(e) =>
                    onItems(
                      items.map((row, n) =>
                        n === i
                          ? { ...row, required: e.target.checked }
                          : row,
                      ),
                    )
                  }
                />
                Obrigatório
              </label>
              <button
                type="button"
                className="text-button"
                onClick={() => onItems(items.filter((_, n) => n !== i))}
              >
                Remover
              </button>
            </div>
          ))}
          <button
            type="button"
            className="button secondary"
            onClick={() =>
              onItems([
                ...items,
                { id: itemId(), label: "", required: true },
              ])
            }
          >
            Adicionar pergunta
          </button>
        </>
      ) : (
        <p className="form-note">
          Usa as perguntas gerais. Sem perguntas próprias.
        </p>
      )}
    </section>
  );
}
