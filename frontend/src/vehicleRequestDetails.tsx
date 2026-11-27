import { dateTime } from "./api";
import type { VehicleDistanceNotice } from "./vehicleDistanceNotices";
import "./vehicleRequestDetails.css";

export function VehicleRequestDetails({ row }: { row: VehicleDistanceNotice }) {
  return (
    <>
      <dl className="vehicle-request-facts">
        <div><dt>Técnico</dt><dd>{row.requester}</dd></div>
        <div><dt>Agendamento</dt><dd>{dateTime(row.starts_at)}</dd></div>
        <div><dt>Veículo solicitado</dt><dd>{row.vehicle}</dd></div>
        <div><dt>Distância da empresa</dt><dd>{row.distance == null ? "A confirmar" : `${row.distance} m`}</dd></div>
      </dl>
      {row.description && <div className="vehicle-request-copy"><strong>Descrição do atendimento</strong><p>{row.description}</p></div>}
      {row.reason && <div className="vehicle-request-copy"><strong>{row.state === "justified" || row.state === "offline" ? "Justificativa de uso" : "Motivo do pedido"}</strong><p>{row.reason}</p></div>}
      {row.offline_reason && <div className="vehicle-request-copy"><strong>Motivo da falta de conexão</strong><p>{row.offline_reason}</p></div>}
    </>
  );
}
