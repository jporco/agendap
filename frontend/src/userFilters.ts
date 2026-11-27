import { specialties } from "./api.ts";
import { searchText } from "./searchText.ts";

export type UserFilter = {
  q: string;
  perfil: string;
  equipe: string;
  acesso: string;
  estado: string;
};

export type FilterableUser = {
  name?: string;
  username?: string;
  role: string;
  permission_profile?: number | null;
  specialty: string;
  group_keys?: string[];
  is_extra_technician: boolean;
  is_active: boolean;
  capabilities: { view_team?: boolean };
};

export type FilterOption = { value: string; label: string };

export function blankUserFilter(): UserFilter {
  return { q: "", perfil: "", equipe: "", acesso: "", estado: "" };
}

export function profileOptions(
  profiles: { id: number; name: string; active: boolean }[],
): FilterOption[] {
  return [
    ...profiles.map((profile) => ({
      value: `profile:${profile.id}`,
      label: profile.name + (profile.active ? "" : " (removido)"),
    })),
    { value: "custom", label: "Permissões personalizadas" },
  ];
}

export const equipeOptions: FilterOption[] = Object.entries(specialties).map(
  ([value, label]) => ({ value, label }),
);

export const acessoOptions: FilterOption[] = [
  { value: "team", label: "Toda a equipe" },
  { value: "own", label: "Próprios atendimentos" },
];

export const estadoOptions: FilterOption[] = [
  { value: "active", label: "Ativo" },
  { value: "inactive", label: "Inativo" },
];

function shownSpecialty(specialty: string) {
  return specialties[specialty] ? specialty : "administrative";
}

export function filterUsers<T extends FilterableUser>(
  users: T[],
  filter: UserFilter,
): T[] {
  const query = searchText(filter.q);
  return users.filter((user) => {
    if (
      query &&
      !searchText(`${user.name || ""} ${user.username || ""}`).includes(query)
    ) {
      return false;
    }
    if (filter.perfil) {
      if (filter.perfil === "custom") {
        if (user.permission_profile != null) return false;
      } else if (`profile:${user.permission_profile}` !== filter.perfil)
        return false;
    }
    if (
      filter.equipe &&
      !(user.group_keys
        ? user.group_keys.includes(filter.equipe)
        : shownSpecialty(user.specialty) === filter.equipe)
    ) {
      return false;
    }
    const team = !!user.capabilities?.view_team;
    if (filter.acesso === "team" && !team) return false;
    if (filter.acesso === "own" && team) return false;
    if (filter.estado === "active" && !user.is_active) return false;
    if (filter.estado === "inactive" && user.is_active) return false;
    return true;
  });
}
