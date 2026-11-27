import { Check, AlertTriangle, Camera, Clock3 } from "lucide-react";
import { dateTime } from "./api";
import { FuelTank } from "./fuelPicker";

const fuels: Record<string, string> = {
  full: "Cheio",
  three_quarters: "3/4",
  half: "1/2",
  quarter: "1/4",
  reserve: "Reserva",
};
const positions: Record<string, string> = {
  front: "Frente",
  rear: "Traseira",
  left: "Lado esquerdo",
  right: "Lado direito",
  panel: "Painel / hodômetro",
  extra: "Foto complementar",
  note: "Foto complementar",
};
const kinds: Record<string, string> = {
  pickup: "Retirada do veículo",
  daily: "Inspeção diária",
  return: "Devolução do veículo",
};
export type InspectionEvidence = {
  id?: number | string;
  kind?: string;
  action?: string;
  created_at?: string;
  occurred_at?: string;
  actor?: string;
  previous_odometer?: number | null;
  odometer: number | null;
  fuel: string;
  answers: Record<string, boolean>;
  items?: Record<string, string>;
  notes?: string;
  photos?: { id: string; url: string; position: string }[];
};
export function FleetInspectionEvidence({
  inspection: i,
  labels = positions,
}: {
  inspection: InspectionEvidence;
  labels?: Record<string, string>;
}) {
  return (
    <section className="fleet-evidence">
      <h3>{kinds[i.kind || i.action || ""] || "Inspeção do veículo"}</h3>
      <dl className="fleet-evidence-meta">
        {(i.created_at || i.occurred_at) && (
          <div>
            <dt>
              <Clock3 size={14} />
              Registrado em
            </dt>
            <dd>{dateTime((i.created_at || i.occurred_at)!)}</dd>
          </div>
        )}
        {i.actor && (
          <div>
            <dt>Responsável</dt>
            <dd>{i.actor}</dd>
          </div>
        )}
        <div>
          <dt>Leitura anterior</dt>
          <dd>
            {Number.isFinite(i.previous_odometer)
              ? i.previous_odometer!.toLocaleString("pt-BR") + " km"
              : "Não registrada"}
          </dd>
        </div>
        <div>
          <dt>Quilometragem registrada</dt>
          <dd>
            {Number.isFinite(i.odometer)
              ? i.odometer!.toLocaleString("pt-BR") + " km"
              : "Não informada"}
          </dd>
        </div>
        <div>
          <dt>Combustível</dt>
          <dd>
            <FuelTank value={i.fuel} />
            {fuels[i.fuel] || i.fuel || "Não informado"}
          </dd>
        </div>
      </dl>
      <h4>Checklist registrado</h4>
      <div className="fleet-answer-grid">
        {Object.entries(i.answers || {}).map(([key, ok]) => (
          <span key={key} className={ok ? "fleet-ok" : "fleet-warning"}>
            {ok ? <Check size={15} /> : <AlertTriangle size={15} />}
            <span>{i.items?.[key] || key}</span>
            <small>{ok ? "Normal" : "Problema"}</small>
          </span>
        ))}
      </div>
      {i.notes?.trim() && (
        <div className="fleet-evidence-notes">
          <h4>Observações</h4>
          <p>{i.notes}</p>
        </div>
      )}
      {!!i.photos?.length && (
        <>
          <h4 className="fleet-photo-heading">
            <Camera size={16} />
            Fotos da inspeção
          </h4>
          <div className="fleet-photo-history">
            {i.photos.map((p) => (
              <a
                key={p.id}
                href={p.url}
                target="_blank"
                rel="noreferrer"
                aria-label={`Abrir foto ${labels[p.position] || positions[p.position] || p.position} em tamanho original`}
              >
                <img
                  src={p.url}
                  alt={
                    labels[p.position] || positions[p.position] || p.position
                  }
                  loading="lazy"
                />
                <span>
                  {labels[p.position] || positions[p.position] || p.position}
                </span>
              </a>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
