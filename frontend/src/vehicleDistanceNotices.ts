export type VehicleDistanceNotice = {
  id: number;
  appointment: number;
  identifier: string;
  starts_at: string;
  client: string;
  description: string;
  technician: number;
  requester: string;
  vehicle: string;
  state: string;
  reason: string;
  offline_reason: string;
  distance: number | null;
  limit: number;
  phone?: string;
};

export function vehicleAlertTitle(row: VehicleDistanceNotice) {
  if (row.state === "no_car") return "Técnico iniciou sem carro";
  if (row.state === "offline") return "Uso de carro registrado sem internet";
  if (row.state === "justified") return "Uso de carro justificado sem aguardar";
  return "Solicitação de carro";
}

export type VehicleRequestAction = "approve" | "deny" | "contact" | "acknowledge";

export type VehicleRequestHistoryRow = VehicleDistanceNotice & {
  events?: VehicleRequestHistoryRow[];
  group_key?: string;
  created_at: string;
  decided_at: string | null;
  decided_by: string;
  decision_reason: string;
  acknowledged: boolean;
  awaiting_decision: boolean;
};

export function vehicleRequestOutcome(row: VehicleRequestHistoryRow) {
  switch (row.state) {
    case "approved": return "Autorizada";
    case "denied": return "Negada";
    case "offline": return "Uso sem internet";
    case "justified": return "Uso justificado sem aguardar";
    case "no_car": return "Iniciado sem carro";
    case "withdrawn": return "Encerrada";
    default: return row.awaiting_decision ? "Aguardando decisão" : "Encerrada";
  }
}
