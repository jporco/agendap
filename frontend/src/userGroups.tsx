import { useState, type FormEvent } from "react";
import { send } from "./api";
import type { User } from "./types";
import { ErrorBox, Submit } from "./components";

export type UserGroup = {
  id: number;
  name: string;
  active: boolean;
  version: number;
  key: string;
  members: number[];
  count: number;
};
export function UserGroups({
  groups,
  users,
  onChange,
  canEdit = true,
}: {
  groups: UserGroup[];
  canEdit?: boolean;
  users: User[];
  onChange: () => Promise<void>;
}) {
  const [edit, setEdit] = useState<Partial<UserGroup>>({
    name: "",
    members: [],
  });
  const [removed, setRemoved] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await send(
        edit.id ? `/api/user-groups/${edit.id}/` : "/api/user-groups/",
        {
          name: edit.name,
          members: edit.members,
          ...(edit.id ? { version: edit.version } : {}),
        },
        edit.id ? "PATCH" : "POST",
      );
      await onChange();
      setEdit({ name: "", members: [] });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="settings-form">
      <h3>Grupos da equipe</h3>
      <p className="muted">
        Organizam os usuários, sem alterar perfis, permissões ou atendimentos.
        Remover desativa o grupo e preserva seus integrantes para restauração.
      </p>
      <ErrorBox message={error} />
      <label className="checkbox-line">
        <input
          type="checkbox"
          checked={removed}
          onChange={(e) => setRemoved(e.target.checked)}
        />
        Mostrar grupos removidos
      </label>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Grupo</th>
              <th>Integrantes</th>
              {canEdit && <th>Ações</th>}
            </tr>
          </thead>
          <tbody>
            {groups
              .filter((g) => removed || g.active)
              .map((g) => (
                <tr key={g.id}>
                  <td>
                    {g.name}
                    {!g.active && <small>Removido</small>}
                  </td>
                  <td>
                    {users
                      .filter((u) => g.members.includes(u.id))
                      .map((u) => u.name)
                      .join(", ") || "Sem integrantes"}
                  </td>
                  {canEdit && <td>
                    <button
                      type="button"
                      className="button secondary compact"
                      disabled={busy || !g.active}
                      onClick={() => {
                        setEdit({ ...g, members: [...g.members] });
                        setError("");
                      }}
                    >
                      Editar integrantes
                    </button>{" "}
                    <button
                      type="button"
                      className="button secondary compact"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        setError("");
                        try {
                          await send(
                            `/api/user-groups/${g.id}/`,
                            { version: g.version, active: !g.active },
                            "PATCH",
                          );
                          await onChange();
                          if (edit.id === g.id)
                            setEdit({ name: "", members: [] });
                        } catch (e) {
                          setError((e as Error).message);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      {g.active ? "Remover" : "Restaurar"}
                    </button>
                  </td>}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {canEdit && <form onSubmit={save}>
        <label className="field">
          {edit.id ? "Editar grupo" : "Novo grupo"}
          <input
            required
            maxLength={100}
            value={edit.name || ""}
            disabled={busy}
            onChange={(e) => setEdit({ ...edit, name: e.target.value })}
          />
        </label>
        <fieldset className="contract-tag-options" disabled={busy}>
          <legend>Integrantes do grupo</legend>
          {users.map((u) => (
            <label className="checkbox-line" key={u.id}>
              <input
                type="checkbox"
                checked={!!edit.members?.includes(u.id)}
                onChange={(e) =>
                  setEdit({
                    ...edit,
                    members: e.target.checked
                      ? [...(edit.members || []), u.id]
                      : (edit.members || []).filter((id) => id !== u.id),
                  })
                }
              />
              {u.name}
              {!u.is_active ? " (inativo)" : ""}
            </label>
          ))}
        </fieldset>
        <div className="form-footer">
          {edit.id && (
            <button
              type="button"
              className="button secondary"
              onClick={() => setEdit({ name: "", members: [] })}
            >
              Cancelar edição
            </button>
          )}
          <Submit busy={busy} />
        </div>
      </form>}
    </section>
  );
}
