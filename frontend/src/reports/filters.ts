export const dimensions = [
  "services",
  "technicians",
  "vehicles",
  "clients",
] as const;
export type Dimension = (typeof dimensions)[number];
export type Selection = { all: boolean; ids: number[] };
export type Filters = {
  start: string;
  end: string;
  status: string;
  mode: "simplified" | "complete";
  quota?: "all" | "with" | "without";
  selections: Record<Dimension, Selection>;
  excludedOrders: number[];
};

/** Backend: "*" = todos, "" = nenhum, "1,2" = só esses IDs. */
export function parameters(filters: Filters, page = 1) {
  const params = new URLSearchParams({
    start: filters.start,
    end: filters.end,
    status: filters.status,
    mode: filters.mode,
    page: String(page),
    quota: filters.quota || "all",
  });
  for (const key of dimensions) {
    const value = filters.selections[key];
    params.set(key, value.all ? "*" : value.ids.join(","));
    params.set(`exclude_${key}`, value.all ? value.ids.join(",") : "");
  }
  params.set("exclude_orders", filters.excludedOrders.join(","));
  return params;
}

/** Serviços/técnicos: vazio. Carros e clientes: todos. */
export const defaultSelections = (): Record<Dimension, Selection> => ({
  services: { all: false, ids: [] },
  technicians: { all: false, ids: [] },
  vehicles: { all: true, ids: [] },
  clients: { all: true, ids: [] },
});

export function toggle(selection: Selection, id: number): Selection {
  return {
    ...selection,
    ids: selection.ids.includes(id)
      ? selection.ids.filter((value) => value !== id)
      : [...selection.ids, id],
  };
}

export function selectionSummary(
  value: Selection,
  unit: { one: string; many: string },
  emptyLabel = "Nenhum",
): string {
  if (value.all) {
    return value.ids.length ? `Todos, exceto ${value.ids.length}` : "Todos";
  }
  if (!value.ids.length) return emptyLabel;
  const n = value.ids.length;
  return `${n} ${n === 1 ? unit.one : unit.many}`;
}

export function isChecked(value: Selection, id: number) {
  return value.all ? !value.ids.includes(id) : value.ids.includes(id);
}
