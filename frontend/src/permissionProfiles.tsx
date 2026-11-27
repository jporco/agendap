import { PermissionGroups, PermissionSearch, matchingPermissions } from "./permissionSearch";
import { useEffect, useRef, useState } from "react";
import { Plus, PenLine, Trash2, RotateCcw } from "lucide-react";
import { send } from "./api";
import { ErrorBox, Field, Panel } from "./components";
import type { Boot } from "./types";

export type { PermissionProfile } from "./profileDefaults";
import { accountDefaults, type PermissionProfile } from "./profileDefaults";
import { UserAccountSettings } from "./userAccountSettings";
import type { UserGroup } from "./userGroups";
export function PermissionProfiles({
  boot,
  profiles,
  groups,
  reload,
  canEdit = true,
}: {
  boot: Boot;
  canEdit?: boolean;
  profiles: PermissionProfile[];
  groups: UserGroup[];
  reload: () => Promise<void>;
}) {
  const [permissionQuery, setPermissionQuery] = useState("");
  const [edit, setEdit] = useState<Partial<PermissionProfile> | null>(null);
  const [removing, setRemoving] = useState<PermissionProfile | null>(null);
  const safeAction = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!removing) return;
    const frame = requestAnimationFrame(() => safeAction.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [removing]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  function defaults(role: string) {
    return Object.fromEntries(
      Object.keys(boot.permissions).map((key) => [
        key,
        boot.roles[role]?.includes(key) || false,
      ]),
    );
  }
  async function change(row: PermissionProfile, remove: boolean) {
    setBusy(true);
    setError("");
    try {
      await send(
        `/api/permission-profiles/${row.id}/`,
        remove
          ? { version: row.version }
          : { version: row.version, active: true },
        remove ? "DELETE" : "PATCH",
      );
      setRemoving(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const permissionEntries = matchingPermissions(boot.permissions, permissionQuery);
  return (
    <section className="permission-profiles" aria-label="Perfis de permissões">
      <div className="profile-heading">
        <div>
          <h2>Perfis de permissões</h2>
          <p className="muted">
            Modelos para preencher grupos, atuação, acesso e permissões.
            Alterações nas permissões valem para usuários que seguem o perfil.
          </p>
        </div>
        {canEdit && <button
          className="button primary"
          onClick={() => {
            setError("");
            const base = profiles
              .filter((p) => p.active && p.role === "technician")
              .sort((a, b) => a.id - b.id)[0];
            setEdit({
              name: "",
              account_defaults: accountDefaults(base || { role: "technician" }),
              organizational_groups: (base?.organizational_groups || []).filter(
                (id) => groups.some((group) => group.id === id && group.active),
              ),
              role: "technician",
              permissions:
                profiles
                  .filter((p) => p.active && p.role === "technician")
                  .sort((a, b) => a.id - b.id)[0]?.permissions ||
                defaults("technician"),
            });
          }}
        >
          <Plus size={16} />
          Novo perfil
        </button>}
      </div>
      <ErrorBox message={error} />
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Perfil</th>
              <th>Permissões habilitadas</th>
              <th>{canEdit ? "Ações" : "Consulta"}</th>
            </tr>
          </thead>
          <tbody>
            {profiles.map((p) => (
              <tr key={p.id}>
                <td>
                  <strong>{p.name}</strong>
                  {!p.active && <small className="muted">Removido</small>}
                </td>
                <td>{Object.values(p.permissions).filter(Boolean).length}</td>
                <td>
                  {!canEdit ? <details>
                    <summary>Permissões</summary>
                    <ul>{Object.entries(p.permissions).filter(([, enabled]) => enabled).map(([key]) =>
                      <li key={key}>{boot.permissions[key] || key}</li>)}</ul>
                  </details> : <div className="profile-row-actions">
                    {p.active ? (
                      <>
                        <button
                          className="button secondary"
                          aria-label={`Editar perfil ${p.name}`}
                          onClick={() => {
                            setError("");
                            setEdit({
                              ...p,
                              permissions: { ...p.permissions },
                            });
                          }}
                        >
                          <PenLine size={15} />
                          Editar
                        </button>
                        <button
                          className="button secondary danger"
                          aria-label={`Remover perfil ${p.name}`}
                          onClick={() => {
                            setError("");
                            setRemoving(p);
                          }}
                        >
                          <Trash2 size={15} />
                          Remover
                        </button>
                      </>
                    ) : (
                      <button
                        className="button secondary"
                        disabled={busy}
                        onClick={() => void change(p, false)}
                      >
                        <RotateCcw size={15} />
                        Restaurar
                      </button>
                    )}
                  </div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && (
        <Panel
          title={
            edit.id
              ? "Editar perfil de permissões"
              : "Novo perfil de permissões"
          }
          onClose={() => !busy && setEdit(null)}
          wide
        >
          <form
            className="panel-body"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError("");
              try {
                const { id, ...payload } = edit;
                await send(
                  `/api/permission-profiles/${id ? id + "/" : ""}`,
                  payload,
                  id ? "PATCH" : "POST",
                );
                setEdit(null);
                await reload();
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <ErrorBox message={error} />
            <Field label="Nome do perfil">
              <input
                required
                maxLength={100}
                value={edit.name || ""}
                onChange={(e) => setEdit({ ...edit, name: e.target.value })}
              />
            </Field>
            <UserAccountSettings
              template
              value={{
                ...accountDefaults(edit as PermissionProfile),
                organizational_groups: edit.organizational_groups || [],
              }}
              groups={groups}
              onChange={(patch) => {
                const { organizational_groups, ...options } = patch;
                setEdit({
                  ...edit,
                  ...(organizational_groups ? { organizational_groups } : {}),
                  account_defaults: {
                    ...accountDefaults(edit as PermissionProfile),
                    ...options,
                  },
                });
              }}
            />
            <PermissionSearch
              value={permissionQuery}
              onChange={setPermissionQuery}
              count={permissionEntries.length}
            />
            <PermissionGroups
              entries={permissionEntries}
              listClassName="permissions"
              renderPermission={(key, label) => (
                <label className="checkbox-line" key={key}>
                  <input
                    type="checkbox"
                    checked={!!edit.permissions?.[key]}
                    onChange={(e) =>
                      setEdit({
                        ...edit,
                        permissions: {
                          ...edit.permissions,
                          [key]: e.target.checked,
                        },
                      })
                    }
                  />
                  {label}
                </label>
              )}
            />
            <div className="form-actions">
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() => setEdit(null)}
              >
                Cancelar
              </button>
              <button className="button primary" disabled={busy}>
                Salvar perfil
              </button>
            </div>
          </form>
        </Panel>
      )}
      {removing && (
        <Panel
          title="Remover perfil de permissões?"
          onClose={() => !busy && setRemoving(null)}
        >
          <div className="panel-body">
            <ErrorBox message={error} />
            <p>
              O perfil <strong>{removing.name}</strong> deixa de aparecer para
              seleção. As permissões dos usuários existentes serão preservadas.
            </p>
            <div className="form-actions">
              <button
                autoFocus
                ref={safeAction}
                className="button secondary"
                disabled={busy}
                onClick={() => setRemoving(null)}
              >
                Voltar
              </button>
              <button
                className="button danger"
                disabled={busy}
                onClick={() => void change(removing, true)}
              >
                Remover perfil
              </button>
            </div>
          </div>
        </Panel>
      )}
    </section>
  );
}
