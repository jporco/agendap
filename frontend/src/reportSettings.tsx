import type { Appointment } from "./types";

export const reportLabels: Record<string, string> = {
  client: "Cliente, contato e endereço",
  technician: "Técnico responsável",
  schedule: "Horários planejados",
  times: "Tempo de execução",
  timeline: "Histórico detalhado de etapas",
  pricing: "Tarifa, desconto e valores",
  request: "Solicitação do cliente",
  resolution: "Serviço realizado",
  checklist: "Checklist do serviço",
  photos: "Fotos",
  documents: "Documentos anexados",
  signature: "Assinatura do cliente",
  vehicle: "Veículo",
  internal_notes: "Observações internas e agendamento",
  location: "Localização GPS das etapas",
};

const CLIENT_KEYS = Object.keys(reportLabels).filter(
  (key) => !["internal_notes", "location"].includes(key),
);
const INTERNAL_KEYS = Object.keys(reportLabels);
const PRINT_KEYS = CLIENT_KEYS;

function defaultSectionOn(key: string, kind: "client" | "internal" | "print") {
  if (kind === "internal") return true;
  if (kind === "print") {
    return ![
      "times",
      "timeline",
      "checklist",
      "photos",
      "documents",
      "vehicle",
    ].includes(key);
  }
  return !["timeline", "times"].includes(key);
}

function defaultMeta(
  key: "show_revision_notice" | "signature_on_all_pages",
  kind: "client" | "internal" | "print",
) {
  if (kind === "internal") return true;
  return false;
}

export function ReportSections({
  value,
  onChange,
  kind = "client",
  internal = false,
  inherit = false,
}: {
  value: Record<string, boolean>;
  onChange: (v: Record<string, boolean>) => void;
  kind?: "client" | "internal" | "print";
  internal?: boolean;
  inherit?: boolean;
}) {
  const resolvedKind = internal ? "internal" : kind;
  const keys =
    resolvedKind === "internal"
      ? INTERNAL_KEYS
      : resolvedKind === "print"
        ? PRINT_KEYS
        : CLIENT_KEYS;

  return (
    <>
      {resolvedKind === "client" && !inherit && (
        <p className="form-note">
          Tempo de execução (início, término e tempo efetivo) desativado por
          padrão. Desmarcar também oculta a seção nas novas cópias de O.S.
          concluídas, sem alterar horários ou documentos já enviados. Tipos de
          serviço respeitam essa opção geral.
        </p>
      )}
      {resolvedKind === "client" && inherit && (
        <p className="form-note">
          Mostrar tempo de execução também depende da opção geral em
          Configurações → Ordens de Serviço.
        </p>
      )}
      {resolvedKind === "print" && !inherit && (
        <p className="form-note">
          Versão resumida para impressão. Fotos, checklist e histórico detalhado
          ficam desligados por padrão; ajuste conforme a necessidade da equipe.
        </p>
      )}
      <div className="report-options">
        {keys.map((key) => {
          const label = reportLabels[key];
          return inherit ? (
            <label key={key}>
              {label}
              <select
                aria-label={label}
                value={key in value ? String(value[key]) : "inherit"}
                onChange={(e) => {
                  const next = { ...value };
                  if (e.target.value === "inherit") delete next[key];
                  else next[key] = e.target.value === "true";
                  onChange(next);
                }}
              >
                <option value="inherit">Usar padrão do sistema</option>
                <option value="true">Mostrar</option>
                <option value="false">Ocultar</option>
              </select>
            </label>
          ) : (
            <label className="checkbox-line" key={key}>
              <input
                type="checkbox"
                checked={
                  value[key] ?? defaultSectionOn(key, resolvedKind)
                }
                onChange={(e) =>
                  onChange({ ...value, [key]: e.target.checked })
                }
              />
              {label}
            </label>
          );
        })}
      </div>
      <h4 className="report-meta-title">Apresentação</h4>
      <div className="report-options">
        {(
          [
            [
              "show_revision_notice",
              "Mostrar aviso de revisão na O.S.",
            ],
            [
              "signature_on_all_pages",
              "Repetir assinatura do cliente em todas as páginas",
            ],
          ] as const
        ).map(([key, label]) =>
          inherit ? (
            <label key={key}>
              {label}
              <select
                aria-label={label}
                value={key in value ? String(value[key]) : "inherit"}
                onChange={(e) => {
                  const next = { ...value };
                  if (e.target.value === "inherit") delete next[key];
                  else next[key] = e.target.value === "true";
                  onChange(next);
                }}
              >
                <option value="inherit">Usar padrão do sistema</option>
                <option value="true">Sim</option>
                <option value="false">Não</option>
              </select>
            </label>
          ) : (
            <label className="checkbox-line" key={key}>
              <input
                type="checkbox"
                checked={value[key] ?? defaultMeta(key, resolvedKind)}
                onChange={(e) =>
                  onChange({ ...value, [key]: e.target.checked })
                }
              />
              {label}
            </label>
          ),
        )}
      </div>
    </>
  );
}
export function InternalReport({
  item,
  className = "button secondary",
}: {
  item: Appointment;
  className?: string;
}) {
  return (
    <a
      className={className}
      target="_blank"
      rel="noreferrer"
      href={`/reports/${item.id}/?internal=1`}
    >
      O.S. interna
    </a>
  );
}

export function PrintReport({
  item,
  className = "button secondary",
}: {
  item: Appointment;
  className?: string;
}) {
  return (
    <a
      className={className}
      target="_blank"
      rel="noreferrer"
      href={`/reports/${item.id}/?print=1`}
    >
      O.S. impressão
    </a>
  );
}
