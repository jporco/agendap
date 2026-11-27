import { useEffect, useState, type FormEvent } from "react";
import { api, send } from "./api";
import { ErrorBox, Submit } from "./components";
import { apiContractKinds, contractLabel } from "./clientContractFilter";

type ContractType = {
  id: number;
  name: string;
  active: boolean;
  available_in_api?: boolean;
};
export function ContractTypesManager({
  apiMode = false,
}: {
  apiMode?: boolean;
}) {
  const [types, setTypes] = useState<ContractType[]>([]),
    [editing, setEditing] = useState<ContractType | null>(null),
    [name, setName] = useState(""),
    [remove, setRemove] = useState<ContractType | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [showRemoved, setShowRemoved] = useState(false);
  async function load() {
    setTypes(
      await api<ContractType[]>("/api/contract-types/?include_inactive=1"),
    );
  }
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, []);
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await send(
        editing ? `/api/contract-types/${editing.id}/` : "/api/contract-types/",
        {
          name: name.trim(),
          ...(!editing && apiMode ? { available_in_api: true } : {}),
        },
        editing ? "PATCH" : "POST",
      );
      setEditing(null);
      setName("");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="settings-form">
      <h3>Grupos de contratos</h3>
      <ErrorBox message={error} />
      <p className="muted">
        Disponíveis na aba Contratos de cada cliente. Remover um tipo desativa
        sua utilização e preserva os registros anteriores.
      </p>
      {apiMode && (
        <p className="muted">
          Grupos da API: {apiContractKinds.map(contractLabel).join(" · ")}. A
          seleção por cliente pode ser ajustada sem alterar a loja.
        </p>
      )}
      <label className="checkbox-line">
        <input
          type="checkbox"
          checked={showRemoved}
          onChange={(e) => setShowRemoved(e.target.checked)}
        />
        Mostrar tipos removidos
      </label>
      <table>
        <thead>
          <tr>
            <th>Tipo</th>
            <th>Ações</th>
          </tr>
        </thead>
        <tbody>
          {types
            .filter(
              (t) =>
                (!apiMode || t.available_in_api) && (showRemoved || t.active),
            )
            .map((t) => (
              <tr key={t.id}>
                <td>
                  {t.name}
                  {!t.active && <small>Removido</small>}
                </td>
                <td>
                  <button
                    type="button"
                    className="button secondary compact"
                    onClick={() => {
                      setEditing(t);
                      setName(t.name);
                    }}
                  >
                    Editar
                  </button>{" "}
                  {t.active ? (
                    <button
                      type="button"
                      className="button secondary compact"
                      onClick={() => setRemove(t)}
                    >
                      Remover
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="button secondary compact"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await send(
                            `/api/contract-types/${t.id}/`,
                            { active: true },
                            "PATCH",
                          );
                          await load();
                        } catch (e) {
                          setError((e as Error).message);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      Restaurar
                    </button>
                  )}
                </td>
              </tr>
            ))}
        </tbody>
      </table>
      {remove && (
        <div role="alert">
          <p>Remover o tipo “{remove.name}” dos contratos disponíveis?</p>
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => setRemove(null)}
          >
            Cancelar
          </button>{" "}
          <button
            type="button"
            className="button danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api(`/api/contract-types/${remove.id}/`, {
                  method: "DELETE",
                });
                setRemove(null);
                await load();
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Confirmar remoção
          </button>
        </div>
      )}
      <form onSubmit={save}>
        <label className="field">
          {editing ? "Editar tipo" : "Novo tipo"}
          <input
            required
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="form-footer">
          {editing && (
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                setEditing(null);
                setName("");
              }}
            >
              Cancelar edição
            </button>
          )}
          <Submit busy={busy} />
        </div>
      </form>
    </section>
  );
}
