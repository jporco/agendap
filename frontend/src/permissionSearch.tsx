import { searchText as fold } from "./searchText";
import { Search } from "lucide-react";
import type { ReactNode } from "react";
export function matchingPermissions(
  permissions: Record<string, string>,
  query: string,
) {
  const terms = fold(query).trim().split(/\s+/).filter(Boolean);
  return Object.entries(permissions).filter(([key, label]) =>
    terms.every((term) => fold(label + " " + key).includes(term)),
  );
}

function isConsultationPermission(key: string) {
  return (
    key.startsWith("view_") ||
    key.startsWith("fleet_view_") ||
    ["fleet_view", "fleet_reports", "mobile_view_clients"].includes(key)
  );
}

export function PermissionGroups({
  entries,
  listClassName,
  renderPermission,
}: {
  entries: [string, string][];
  listClassName: string;
  renderPermission: (key: string, label: string) => ReactNode;
}) {
  const groups = [
    {
      label: "Somente consulta",
      options: entries.filter(([key]) => isConsultationPermission(key)),
    },
    {
      label: "Edição e outras ações",
      options: entries.filter(([key]) => !isConsultationPermission(key)),
    },
  ];
  return (
    <div className="permission-groups">
      {groups.map(
        ({ label, options }) =>
          options.length > 0 && (
            <fieldset key={label} className="permission-group">
              <legend>{label}</legend>
              <div className={listClassName}>
                {options.map(([key, name]) => renderPermission(key, name))}
              </div>
            </fieldset>
          ),
      )}
    </div>
  );
}

export function PermissionSearch({
  value,
  onChange,
  count,
}: {
  value: string;
  onChange: (v: string) => void;
  count: number;
}) {
  return (
    <div className="permission-search">
      <label>
        <Search size={16} />
        <input
          type="search"
          aria-label="Pesquisar permissões"
          placeholder="Pesquisar permissões…"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      <small aria-live="polite">
        {count} {count === 1 ? "permissão" : "permissões"}
      </small>
    </div>
  );
}
