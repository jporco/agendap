import { Search } from "lucide-react";
import {
  acessoOptions,
  blankUserFilter,
  equipeOptions,
  estadoOptions,
  type FilterOption,
  type UserFilter,
} from "./userFilters";

const fields: {
  key: Exclude<keyof UserFilter, "q">;
  label: string;
  options: FilterOption[];
}[] = [
  { key: "perfil", label: "Perfil de permissões", options: [] },
  { key: "equipe", label: "Equipe", options: equipeOptions },
  { key: "acesso", label: "Acesso à agenda", options: acessoOptions },
  { key: "estado", label: "Estado", options: estadoOptions },
];

export function UserListFilters({
  value,
  onChange,
  groups,
  profiles,
}: {
  value: UserFilter;
  onChange: (next: UserFilter) => void;
  groups?: FilterOption[];
  profiles: FilterOption[];
}) {
  const active =
    !!value.q.trim() || fields.some((field) => value[field.key] !== "");
  return (
    <div className="user-filters">
      {fields.map((field) => (
        <label key={field.key}>
          {field.label}
          <select
            aria-label={field.label}
            value={value[field.key]}
            onChange={(event) =>
              onChange({ ...value, [field.key]: event.target.value })
            }
          >
            <option value="">Todos</option>
            {(field.key === "perfil"
              ? profiles
              : field.key === "equipe" && groups
                ? groups
                : field.options
            ).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      <div className="search-input user-filters-search">
        <Search size={15} aria-hidden />
        <input
          type="search"
          aria-label="Buscar usuário"
          placeholder="Nome ou usuário…"
          value={value.q}
          onChange={(event) => onChange({ ...value, q: event.target.value })}
        />
      </div>
      {active && (
        <button
          type="button"
          className="user-filters-clear"
          onClick={() => onChange(blankUserFilter())}
        >
          Remover filtros
        </button>
      )}
    </div>
  );
}
