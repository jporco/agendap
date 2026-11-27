export const contractLabels: Record<string, string> = {
  prestacao: "Prestação",
  impressoras: "Impressoras",
  computadores: "Computadores",
  equipamentos: "Equipamentos",
};

export const apiContractKinds = [
  "prestacao",
  "impressoras",
  "computadores",
  "equipamentos",
];
const knownOrder = apiContractKinds;

export type ContractOption = { value: string; label: string };

export function contractLabel(kind: string) {
  return contractLabels[kind] || kind;
}

export function contractFilterOptions(
  kinds: string[],
  uncontracted: boolean,
): ContractOption[] {
  const unique = [...new Set(kinds.filter((kind) => kind && kind !== "none"))];
  unique.sort((a, b) => {
    const ia = knownOrder.indexOf(a);
    const ib = knownOrder.indexOf(b);
    if (ia === -1 && ib === -1) {
      return contractLabel(a).localeCompare(contractLabel(b), "pt");
    }
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });
  const options = unique.map((kind) => ({
    value: kind,
    label: contractLabel(kind),
  }));
  if (uncontracted) options.push({ value: "none", label: "Sem contrato" });
  return options;
}

export function matchesContract(types: string[] | undefined, filter: string) {
  const list = (types ?? []).filter((kind) => kind);
  if (!filter) return true;
  if (filter === "none") return list.length === 0;
  return list.includes(filter);
}
