import { useId } from "react";
import type { AccountDefaults } from "./profileDefaults";
import "./userSettings.css";
type Settings = AccountDefaults & { organizational_groups: number[] };
export function UserAccountSettings({
  value,
  groups,
  onChange,
  protectSelf = false,
  template = false,
  requireGroup = false,
}: {
  value: Settings;
  groups: { id: number; name: string; active: boolean }[];
  onChange: (patch: Partial<Settings>) => void;
  protectSelf?: boolean;
  template?: boolean;
  requireGroup?: boolean;
}) {
  const hint = useId();
  const active = groups.filter((group) => group.active),
    hasGroup = active.some((group) =>
      value.organizational_groups?.includes(group.id),
    );
  return (
    <section
      className="user-account-settings"
      aria-label="Equipe, atuação e acesso"
    >
      <fieldset
        className="user-team-options"
        tabIndex={-1}
        aria-describedby={hasGroup ? undefined : hint}
      >
        <legend>{template ? "Grupos padrão" : "Grupos do usuário"}</legend>
        <p className="muted">
          {template
            ? "Preenchidos ao selecionar este perfil no usuário."
            : "Grupos não alteram as permissões de acesso."}
        </p>
        <div className="user-group-grid">
          {active.map((group) => (
            <label className="checkbox-line" key={group.id}>
              <input
                type="checkbox"
                checked={!!value.organizational_groups?.includes(group.id)}
                onChange={(e) =>
                  onChange({
                    organizational_groups: e.target.checked
                      ? [...(value.organizational_groups || []), group.id]
                      : (value.organizational_groups || []).filter(
                          (id) => id !== group.id,
                        ),
                  })
                }
              />
              {group.name}
            </label>
          ))}
        </div>
        <p id={hint} className="user-group-hint" hidden={hasGroup}>
          {hasGroup
            ? ""
            : requireGroup
              ? "Selecione ao menos um grupo ativo para salvar o usuário."
              : "Sem grupo padrão. Será necessário escolher um grupo ao cadastrar o usuário."}
        </p>
      </fieldset>
      <div className="user-options-grid">
        <fieldset>
          <legend>Atuação na agenda</legend>
          <label className="checkbox-line">
            <input
              type="checkbox"
              checked={value.is_technician && !value.is_extra_technician}
              onChange={(e) =>
                onChange({
                  is_technician: e.target.checked,
                  is_extra_technician: false,
                })
              }
            />
            Recebe atendimentos como técnico
          </label>
          <label className="checkbox-line">
            <input
              type="checkbox"
              checked={!!value.is_extra_technician}
              onChange={(e) =>
                onChange({
                  is_technician: e.target.checked,
                  is_extra_technician: e.target.checked,
                })
              }
            />
            Recebe atendimentos como técnico extra
          </label>
        </fieldset>
        <fieldset>
          <legend>Acesso ao sistema</legend>
          <label className="checkbox-line">
            <input
              type="checkbox"
              disabled={protectSelf}
              checked={value.is_active}
              onChange={(e) => onChange({ is_active: e.target.checked })}
            />
            Usuário ativo
          </label>
          <label className="checkbox-line">
            <input
              type="checkbox"
              checked={value.mobile_available !== false}
              onChange={(e) => onChange({ mobile_available: e.target.checked })}
            />
            Disponível para operar pelo aplicativo Android
          </label>
        </fieldset>
      </div>
      <label className="checkbox-line readonly-setting">
        <input
          type="checkbox"
          checked={!!value.read_only}
          onChange={(e) => onChange({ read_only: e.target.checked })}
        />
        <span>
          <strong>Somente visualização</strong>
          <small className="muted">
            Permite consultar os dados autorizados. Impede todas as alterações,
            mesmo com permissões individuais habilitadas.
          </small>
        </span>
      </label>
    </section>
  );
}
