import { useEffect, useState } from "react";
import { Plus, Trash2, Save, RotateCcw } from "lucide-react";
import { api, send } from "./api";
import { ErrorBox } from "./components";
import "./fleetChecklist.css";

type Definition = { id: string; label: string };
type Configuration = { items: Definition[]; revision: string };

export function FleetChecklist({ onSaved }: { onSaved: () => Promise<void> }) {
  const [saved, setSaved] = useState<Configuration | null>(null);
  const [items, setItems] = useState<Definition[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    api<Configuration>("/api/fleet/checklist/")
      .then((data) => {
        if (active) {
          setSaved(data);
          setItems(data.items);
          setError("");
        }
      })
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [reload]);
  const dirty =
    !!saved && JSON.stringify(items) !== JSON.stringify(saved.items);
  return (
    <section
      className="fleet-checklist-editor"
      aria-label="Configuração do checklist da frota"
    >
      <header>
        <h2>Situação do veículo</h2>
        <p className="muted">
          Itens que o técnico avalia como Normal ou Problema. Alterações valem
          para os próximos checklists; inspeções anteriores e formulários já
          abertos mantêm seus registros.
        </p>
      </header>
      <ErrorBox message={error} />
      {notice && (
        <p role="status" className="fleet-success">
          {notice}
        </p>
      )}
      {!saved ? (
        <p role="status">Carregando checklist…</p>
      ) : (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy || !dirty) return;
            setBusy(true);
            setError("");
            setNotice("");
            try {
              const result = await send<Configuration>(
                "/api/fleet/checklist/",
                { revision: saved.revision, items },
              );
              setSaved(result);
              setItems(result.items);
              setNotice(
                "Checklist salvo. Os próximos formulários no web e aplicativo usarão estes itens.",
              );
              await onSaved();
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <ol className="fleet-checklist-editor-list">
            {items.map((item, index) => (
              <li key={item.id}>
                <span className="muted" aria-hidden="true">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <label>
                  <span className="sr-only">Nome do item {index + 1}</span>
                  <input
                    required
                    maxLength={100}
                    value={item.label}
                    disabled={busy}
                    placeholder="Ex.: Limpadores do para-brisa"
                    onChange={(event) =>
                      setItems((old) =>
                        old.map((row) =>
                          row.id === item.id
                            ? { ...row, label: event.target.value }
                            : row,
                        ),
                      )
                    }
                  />
                </label>
                <small className="muted">Normal / Problema</small>
                <button
                  type="button"
                  className="icon-button danger"
                  disabled={busy || items.length === 1}
                  aria-label={`Remover ${item.label || `item ${index + 1}`}`}
                  title="Remover dos próximos checklists"
                  onClick={() => {
                    if (
                      window.confirm(
                        `Remover “${item.label || `Item ${index + 1}`}” dos próximos checklists? O histórico será preservado.`,
                      )
                    )
                      setItems((old) =>
                        old.filter((row) => row.id !== item.id),
                      );
                  }}
                >
                  <Trash2 size={17} />
                </button>
              </li>
            ))}
          </ol>
          <div className="fleet-actions">
            <button
              type="button"
              className="button secondary"
              disabled={busy || items.length >= 40}
              onClick={() =>
                setItems((old) => [
                  ...old,
                  {
                    id: `item_${crypto.randomUUID().replaceAll("-", "")}`,
                    label: "",
                  },
                ])
              }
            >
              <Plus size={16} />
              Adicionar item
            </button>
            <button
              type="submit"
              className="button primary"
              disabled={busy || !dirty}
            >
              <Save size={16} />
              {busy ? "Salvando…" : "Salvar checklist"}
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => {
                if (
                  !dirty ||
                  window.confirm(
                    "Descartar alterações ainda não salvas e recarregar?",
                  )
                )
                  setReload((value) => value + 1);
              }}
            >
              <RotateCcw size={16} />
              Recarregar
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
