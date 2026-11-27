import assert from "node:assert/strict";
import {
  acessoOptions,
  blankUserFilter,
  equipeOptions,
  estadoOptions,
  filterUsers,
  profileOptions,
  type FilterableUser,
} from "../userFilters.ts";

const user = (patch: Partial<FilterableUser> = {}): FilterableUser => ({
  name: "Técnico Exemplo",
  username: "tecnico",
  role: "technician",
  specialty: "external",
  is_extra_technician: false,
  is_active: true,
  capabilities: { view_team: false },
  ...patch,
});

const rows = [
  user({
    name: "Administrador",
    username: "admin",
    role: "admin",
    permission_profile: 11,
    specialty: "administrative",
    capabilities: { view_team: true },
  }),
  user({
    name: "Adriani Martins",
    username: "adriani.martins",
    role: "monitor",
    permission_profile: 22,
    specialty: "internal",
    capabilities: { view_team: true },
  }),
  user({
    name: "Ana Oliveira",
    username: "ana.oliveira",
    role: "technician",
    permission_profile: 22,
    specialty: "external",
  }),
  user({
    name: "Bruno Costa",
    username: "bruno.costa",
    role: "technician",
    permission_profile: 22,
    specialty: "external",
    is_extra_technician: true,
  }),
  user({
    name: "Carlos Admin",
    username: "carlos.admin",
    role: "admin",
    specialty: "administrative",
    is_extra_technician: true,
    capabilities: { view_team: true },
    is_active: false,
  }),
  user({
    name: "Diego Silva",
    username: "diego.silva",
    role: "technician",
    specialty: "",
    is_active: false,
  }),
];

assert.deepEqual(
  profileOptions([
    { id: 11, name: "Gerência local", active: true },
    { id: 22, name: "Consulta personalizada", active: true },
    { id: 33, name: "Antigo", active: false },
  ]),
  [
    { value: "profile:11", label: "Gerência local" },
    { value: "profile:22", label: "Consulta personalizada" },
    { value: "profile:33", label: "Antigo (removido)" },
    { value: "custom", label: "Permissões personalizadas" },
  ],
);
assert.deepEqual(
  equipeOptions.map((item) => item.label),
  ["Externo", "Interno", "Impressoras", "Administrativo"],
);
assert.deepEqual(
  acessoOptions.map((item) => item.label),
  ["Toda a equipe", "Próprios atendimentos"],
);
assert.deepEqual(
  estadoOptions.map((item) => item.label),
  ["Ativo", "Inativo"],
);

assert.equal(filterUsers(rows, blankUserFilter()).length, rows.length);

const sameProfile = filterUsers(rows, {
  ...blankUserFilter(),
  perfil: "profile:22",
});
assert.equal(sameProfile.length, 3);
assert.deepEqual(
  sameProfile.map((x) => x.role),
  ["monitor", "technician", "technician"],
);
assert.equal(
  filterUsers(rows, { ...blankUserFilter(), perfil: "custom" }).length,
  2,
);
assert.equal(
  filterUsers(rows, { ...blankUserFilter(), perfil: "profile:999" }).length,
  0,
);

const internal = filterUsers(rows, {
  ...blankUserFilter(),
  equipe: "internal",
});
assert.equal(internal.length, 1);
assert.equal(internal[0].role, "monitor");

const office = filterUsers(rows, {
  ...blankUserFilter(),
  equipe: "administrative",
});
assert.equal(office.length, 3);

const team = filterUsers(rows, { ...blankUserFilter(), acesso: "team" });
assert.ok(team.every((item) => item.capabilities.view_team));
assert.equal(team.length, 3);

const own = filterUsers(rows, { ...blankUserFilter(), acesso: "own" });
assert.ok(own.every((item) => !item.capabilities.view_team));
assert.equal(own.length, 3);

const inactive = filterUsers(rows, {
  ...blankUserFilter(),
  estado: "inactive",
});
assert.equal(inactive.length, 2);
assert.ok(inactive.every((item) => !item.is_active));

const combined = filterUsers(rows, {
  q: "",
  perfil: "profile:22",
  equipe: "external",
  acesso: "own",
  estado: "active",
});
assert.equal(combined.length, 2);
assert.ok(
  combined.every(
    (item) =>
      item.role === "technician" &&
      item.specialty === "external" &&
      !item.capabilities.view_team &&
      item.is_active,
  ),
);

assert.equal(
  filterUsers(rows, {
    q: "",
    perfil: "profile:11",
    equipe: "external",
    acesso: "",
    estado: "",
  }).length,
  0,
);

const byName = filterUsers(rows, { ...blankUserFilter(), q: "adriani" });
assert.equal(byName.length, 1);
assert.equal(byName[0].username, "adriani.martins");

const byUsername = filterUsers(rows, {
  ...blankUserFilter(),
  q: "ana.oliveira",
});
assert.equal(byUsername.length, 1);
assert.equal(byUsername[0].name, "Ana Oliveira");

const byPartial = filterUsers(rows, {
  ...blankUserFilter(),
  q: "oliveira",
});
assert.equal(byPartial.length, 1);
assert.equal(byPartial[0].username, "ana.oliveira");

const folded = filterUsers(rows, { ...blankUserFilter(), q: "Administrador" });
assert.equal(folded.length, 1);
assert.equal(folded[0].username, "admin");

const namedAndFiltered = filterUsers(rows, {
  ...blankUserFilter(),
  q: "bruno",
  perfil: "profile:22",
  equipe: "external",
});
assert.equal(namedAndFiltered.length, 1);
assert.equal(namedAndFiltered[0].username, "bruno.costa");

assert.equal(
  filterUsers(rows, { ...blankUserFilter(), q: "xyz-inexistente" }).length,
  0,
);

console.log("userFilters: ok");
