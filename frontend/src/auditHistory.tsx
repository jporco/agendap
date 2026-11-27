import { useState } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal } from "lucide-react";
import { api, dateTime } from "./api";
import { ErrorBox, Panel } from "./components";
export const actionNames: Record<string, string> = {
  fleet_auto_release: "Veículo liberado automaticamente à meia-noite",
  client_contact: "Contatos do cliente atualizados",
  user_group: "Grupo da equipe alterado",
  duplicate: "Cliente duplicado",
  execution_solo: "Execução individual definida",
  execution_joint: "Execução em conjunto definida",
  joint_draft: "Preenchimento compartilhado atualizado",
  joint_reconciled: "Sincronização conjunta conciliada",
  participation_end: "Participação encerrada",
  mobile_delivered: "Recebimento no aplicativo confirmado",
  dispatch_notice: "Aviso enviado pelo técnico",
  dispatch_response: "Resposta ao aviso do técnico",
  login: "Entrada",
  create: "Cadastro",
  update: "Edição",
  updated: "Alteração",
  schedule: "Agendamento",
  scheduled: "Agendamento",
  rescheduled: "Reagendamento",
  swap: "Troca de horário/técnico",
  cancel: "Cancelamento",
  cancelled: "Cancelamento",
  permanent_delete: "Exclusão definitiva",
  correct_completed: "Correção da O.S.",
  corrected: "Correção da O.S.",
  correct: "Correção",
  working: "Início",
  traveling: "Deslocamento",
  completed: "Conclusão",
  settings: "Configurações",
  attachment: "Anexo",
  remove_attachment: "Retirada de anexo",
  reserve: "Reserva",
  edit_reservation: "Reserva alterada",
  cancel_reservation: "Cancelamento de reserva",
  use_reservation: "Reserva utilizada",
  absence: "Folga/férias",
  edit_absence: "Edição de folga/férias",
  cancel_absence: "Retirada de folga/férias",
  availability_override: "Exceção de disponibilidade",
  update_in_progress: "Alteração durante execução",
  vehicle: "Veículo alterado",
  service_changed: "Serviço alterado",
  report_resend: "Reenvio da O.S.",
  discount: "Desconto alterado",
  charge: "Valor adicional",
  delete_user: "Acesso excluído",
  start_reverted: "Início desfeito",
  undo_start: "Início desfeito",
  apply_store_client: "Atualização com dados da loja",
  import_from_store: "Importação da loja",
  link_store_client: "Vínculo com cadastro da loja",
  restore_source: "Restauração dos dados da loja",
  start_store_import: "Importação de clientes iniciada",
  deactivate: "Desativação",
  activate: "Reativação",
  delete: "Exclusão",
  restore: "Restauração",
  logo: "Logo alterado",
  attachment_description: "Descrição da foto alterada",
  vehicle_changed: "Veículo alterado",
  vehicle_distance_requested: "Uso de carro solicitado",
  vehicle_distance_approved: "Uso de carro autorizado",
  vehicle_distance_denied: "Uso de carro negado",
  vehicle_distance_offline: "Uso de carro registrado sem internet",
  vehicle_distance_justified: "Uso de carro justificado sem aguardar",
  vehicle_distance_no_car: "Técnico iniciou sem carro",
  vehicle_distance_acknowledged: "Aviso de carro reconhecido",
  vehicle_distance_contact: "Mensagem da gerência sobre o carro",
  vehicle_request: "Entrega de veículo solicitada",
  vehicle_release: "Veículo liberado",
  vehicle_request_acknowledge: "Entrega de veículo reconhecida",
  vehicle_request_cancel: "Entrega de veículo cancelada",
  vehicle_request_deliver: "Veículo entregue",
  mobile_sync_decision: "Decisão administrativa de sincronização",
  mobile_sync_archive_confirmed: "Arquivamento no celular confirmado",
  mobile_sync_decision_applied: "Correção de sincronização aplicada",
  offline_policy_reconciled: "Regras de sincronização conciliadas",
  offline_review: "Revisão da sincronização",
  sync_resolution: "Decisão administrativa de sincronização",
  client_delete: "Cliente excluído",
  client_restore: "Cliente restaurado",
  client_activate: "Cliente reativado",
  client_deactivate: "Cliente desativado",
  paused: "Pausa",
  resumed: "Retomada",
  mobile_login: "Entrada pelo celular",
  smtp_configured: "Envio de e-mail configurado",
  attachment_pending: "Foto aguardando sincronização",
  attachment_received: "Foto sincronizada",
  clear_test_appointments: "Limpeza administrativa de atendimentos",
};
export const actionLabel = (name: string) =>
  actionNames[name] || "Alteração registrada";
export const entityNames: Record<string, string> = {
  FleetCustody: "Uso de veículo",
  UserTeamGroup: "Grupo da equipe",
  Appointment: "Atendimento",
  AppointmentDeletion: "Atendimento excluído",
  Client: "Cliente",
  User: "Usuário",
  Service: "Serviço",
  Vehicle: "Veículo",
  Attachment: "Foto",
  Charge: "Valor adicional",
  CompanySettings: "Configurações",
  Contract: "Contrato",
  ContractType: "Tipo de contrato",
  ClientImportJob: "Importação de clientes",
  ScheduleReservation: "Reserva",
  TechnicianAbsence: "Folga/férias",
};
const fieldNames: Record<string, string> = {
  billing_policy: "Regras de cobrança",
  service_address: "Endereço do atendimento",
  released_at: "Liberado em",
  processed_at: "Registrado pelo sistema em",
  cancelled_requests: "Solicitações encerradas",
  photo_policy: "Exigência de fotos do serviço",
  ended_at: "Participação encerrada em",
  recorded_at: "Horário registrado no celular",
  effective_at: "Horário aplicado no atendimento",
  joint_base: "Base do preenchimento conjunto",
  joint_from_state: "Etapa anterior no celular",
  received_at: "Recebido no aplicativo em",
  confirmed_at: "Confirmado no servidor em",
  initial_download: "Primeiro download confirmado",
  via_notification: "Recebido por notificação",
  downloaded_version: "Versão recebida no aplicativo",
  delay_seconds: "Tempo até o recebimento (segundos)",
  source: "Origem",
  uploaded_by: "Enviado por",
  before_revision: "Versão anterior",
  after_revision: "Nova versão",
  expected_minutes: "Duração prevista (minutos)",
  api_check_enabled: "Verificação na API",
  api_contract_types_override: "Contratos definidos na agenda",
  api_local_contract_types: "Grupos personalizados",
  members: "Integrantes",
  source_client: "Cliente original",
  source_name: "Nome original",
  starts_at: "Início previsto",
  ends_at: "Fim previsto",
  technician: "Técnico",
  partners: "Técnicos adicionais",
  vehicle: "Veículo",
  client: "Cliente",
  service: "Serviço",
  description: "Solicitação do cliente",
  resolution: "Serviço realizado",
  internal_notes: "Observações internas",
  price: "Valor",
  discount_type: "Tipo de desconto",
  discount_value: "Desconto",
  priority: "Prioridade",
  status: "Estado",
  identifier: "Atendimento",
  client_name: "Cliente",
  technician_name: "Técnico",
  name: "Nome",
  email: "E-mail",
  phone: "Telefone",
  address: "Endereço",
  document: "CPF/RG/CNPJ",
  contact: "Contato",
  code: "Código do cliente",
  external_id: "Código de vínculo na loja",
  active: "Ativo",
  is_active: "Usuário ativo",
  first_name: "Nome",
  last_name: "Sobrenome",
  username: "Usuário",
  role: "Perfil",
  permission_overrides: "Permissões individuais",
  account_defaults: "Padrões do usuário",
  organizational_groups: "Grupos do usuário",
  read_only: "Somente visualização",
  mobile_available: "Disponível no aplicativo Android",
  is_technician: "Recebe atendimentos",
  is_extra_technician: "Técnico extra",
  mobile_enabled: "Acesso pelo celular",
  block_future_day_starts: "Bloquear início em dias seguintes",
  business_hours: "Horários de funcionamento",
  business_on_call_days: "Dias com plantão disponível",
  business_hours_note: "Observação dos horários e plantão",
  local_data: "Dados locais",
  source_data: "Dados da loja",
  default_service: "Serviço padrão",
  report_delivery: "Entrega da O.S.",
  action: "Decisão",
  occurred_at: "Horário registrado no celular",
  without_location: "Dispensa de localização",
  channel: "Canal",
  targets: "Destinatários",
  amount: "Valor",
  collected: "Recebido",
  type: "Tipo",
  value: "Valor",
  note: "Observação",
  kind: "Tipo",
  starts_at_original: "Horário original",
  counts: "Registros removidos",
  appointment: "Atendimento",
  recipient_name: "Nome do recebedor",
  recipient_document: "Documento do recebedor",
  recipient_document_type: "Tipo de documento",
  checklist: "Checklist do serviço",
  whatsapp_prepared_only: "PDF preparado para compartilhar no WhatsApp",
  recoverable: "Pode ser restaurado",
  category: "Categoria da foto",
};
const billingFields: Record<string, string> = {
  mode: "Forma de cobrança", rate: "Tarifa", minimum: "Mínimo cobrado (min)",
  interval: "Intervalo de cobrança (min)", tolerance: "Tolerância (min)",
  discount_limit: "Limite de desconto (%)",
  quantity_limit: "Limite da cota", quantity_period: "Período da cota",
  quantity_excess_price: "Valor excedente",
};
const label = (key: string) => fieldNames[key] || billingFields[key] || key.replaceAll("_", " ");
export type AuditRow = {
  id: number;
  actor: string;
  action: string;
  at: string;
  details: Record<string, any>;
};
const statusNames: Record<string, string> = {
  scheduled: "Agendado",
  traveling: "Em deslocamento",
  working: "Em atendimento",
  paused: "Pausado",
  completed: "Concluído",
  cancelled: "Cancelado",
  deleted: "Excluído",
  none: "Sem desconto",
  amount: "Valor",
  percent: "Porcentagem",
  retry: "Autorizar reenvio",
  archive: "Manter servidor e arquivar no celular",
  fixed: "Valor fixo", hourly: "Por hora", quantity: "Por quantidade",
  vacation: "Férias",
  leave: "Folga",
};
const value = (x: unknown): string =>
  x === null || x === undefined || x === ""
    ? "—"
    : typeof x === "boolean"
      ? x
        ? "Sim"
        : "Não"
      : Array.isArray(x)
        ? x.map(value).join("; ") || "Nenhum"
        : typeof x === "object"
          ? Object.entries(x)
              .map(([k, v]) => `${label(k)}: ${value(v)}`)
              .join(" · ") || "—"
          : typeof x === "string" &&
              /^\d{4}-\d{2}-\d{2}T/.test(x) &&
              !Number.isNaN(Date.parse(x))
            ? dateTime(x)
            : statusNames[String(x)] || String(x);
const technicalFields = new Set([
  "before",
  "after",
  "changes",
  "reason",
  "fields",
  "history",
  "fingerprint",
  "guard",
  "operation",
  "decision",
  "id",
  "by",
  "state",
  "scope",
  "photo_ids",
  "technician_id",
  "client_id",
  "technician",
  "request_id",
  "snapshot",
  "request",
  "holder",
  "version",
  "approved_by",
  "revision",
]);
export function AuditDetails({ details }: { details: Record<string, any> }) {
  const changes = details.changes || {};
  const before = Object.keys(changes).length
      ? Object.fromEntries(
          Object.entries(changes).map(([k, v]) => [k, (v as any).before]),
        )
      : details.before && typeof details.before === "object"
        ? { ...details.before }
        : details.before !== undefined
          ? { value: details.before }
          : {},
    after = Object.keys(changes).length
      ? Object.fromEntries(
          Object.entries(changes).map(([k, v]) => [k, (v as any).after]),
        )
      : details.after && typeof details.after === "object"
        ? { ...details.after }
        : details.after !== undefined
          ? { value: details.after }
          : {};
  const oldBilling = before.billing_policy;
  const newBilling = after.billing_policy;
  if (oldBilling && newBilling && typeof oldBilling === "object" && typeof newBilling === "object") {
    delete before.billing_policy;
    delete after.billing_policy;
    for (const key of new Set([...Object.keys(oldBilling), ...Object.keys(newBilling)])) {
      if (oldBilling[key] === newBilling[key]) continue;
      before[key] = oldBilling[key];
      after[key] = newBilling[key];
    }
  }
  const keys = Array.from(
    new Set([...Object.keys(before), ...Object.keys(after)]),
  );
  const minutes = (start: unknown, end: unknown) => {
    if (typeof start !== "string" || typeof end !== "string") return null;
    const total = (Date.parse(end) - Date.parse(start)) / 60000;
    return Number.isFinite(total) && total > 0 ? Math.round(total) : null;
  };
  const priorDuration = minutes(before.starts_at, before.ends_at);
  const nextDuration = minutes(
    after.starts_at ?? before.starts_at,
    after.ends_at ?? before.ends_at,
  );
  const durationText = (total: number) =>
    `${Math.floor(total / 60) ? `${Math.floor(total / 60)} h` : ""}${total % 60 ? ` ${total % 60} min` : ""}`.trim();
  const info = Object.entries(details).filter(
    ([key, v]) => !technicalFields.has(key) && v !== null && v !== undefined,
  );
  return (
    <div className="audit-details">
      {details.reason && (
        <p>
          <strong>Motivo:</strong> {details.reason}
        </p>
      )}
      {keys.length > 0 && (
        <dl>
          {!("expected_minutes" in before) &&
            priorDuration !== null &&
            nextDuration !== null &&
            priorDuration !== nextDuration && (
              <div>
                <dt>Duração prevista</dt>
                <dd>
                  {durationText(priorDuration)} → {durationText(nextDuration)}
                </dd>
              </div>
            )}
          {keys.map((key) => (
            <div key={key}>
              <dt>{label(key)}</dt>
              <dd>
                {value(before[key])}
                {key in after && <> → {value(after[key])}</>}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {Array.isArray(details.fields) && (
        <p>
          Campos:{" "}
          {details.fields.length
            ? details.fields.map((k: string) => label(k)).join(", ")
            : "Nenhum"}
        </p>
      )}
      {details.history?.map((row: AuditRow, i: number) => (
        <section key={i}>
          <strong>
            {actionLabel(row.action)} · {row.actor}
          </strong>
          <small>{dateTime(row.at)}</small>
          <AuditDetails details={row.details} />
        </section>
      ))}
      {!!info.length && (
        <dl>
          {info.map(([key, v]) => (
            <div key={key}>
              <dt>{label(key)}</dt>
              <dd>{key === "identifier" ? `#${v}` : value(v)}</dd>
            </div>
          ))}
        </dl>
      )}
      {!keys.length &&
        !details.reason &&
        !details.fields &&
        !details.history?.length &&
        !info.length && <p>Sem detalhes adicionais registrados.</p>}
    </div>
  );
}
export function AppointmentAuditTrail({ id }: { id: number }) {
  const [rows, setRows] = useState<AuditRow[] | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function load() {
    setBusy(true);
    setError("");
    try {
      setRows(await api<AuditRow[]>(`/api/appointments/${id}/history/`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="appointment-audit-trail"
      onToggle={(e) => {
        if (e.currentTarget.open && rows === null && !busy) void load();
      }}
    >
      <summary>Ver alterações detalhadas registradas</summary>
      <ErrorBox message={error} />
      {busy && <p role="status">Carregando alterações…</p>}
      {error && (
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={() => void load()}
        >
          Tentar novamente
        </button>
      )}
      {rows?.map((row) => (
        <section className="audit-entry" key={row.id}>
          <strong>
            {actionLabel(row.action)} · {row.actor}
          </strong>
          <small>{dateTime(row.at)}</small>
          <AuditDetails details={row.details} />
        </section>
      ))}
    </details>
  );
}

export function HistoryButton({
  id,
  identifier,
}: {
  id: number;
  identifier?: string;
}) {
  const [open, setOpen] = useState(false),
    [rows, setRows] = useState<AuditRow[]>([]),
    [error, setError] = useState("");
  return (
    <>
      <button
        className="icon-button"
        aria-label="Ver histórico completo de alterações"
        title="Ver histórico completo de alterações"
        onClick={() => {
          setOpen(true);
          setError("");
          api<AuditRow[]>(`/api/appointments/${id}/history/`)
            .then(setRows)
            .catch((e) => setError(e.message));
        }}
      >
        <MoreHorizontal size={17} />
      </button>
      {open &&
        createPortal(
          <Panel
            title={`Histórico do atendimento #${identifier || id}`}
            onClose={() => setOpen(false)}
          >
            <div className="panel-body">
              <ErrorBox message={error} />
              {rows.map((row) => (
                <section className="audit-entry" key={row.id}>
                  <strong>
                    {actionLabel(row.action)} · {row.actor}
                  </strong>
                  <small>{dateTime(row.at)}</small>
                  <AuditDetails details={row.details} />
                </section>
              ))}
            </div>
          </Panel>,
          document.body,
        )}
    </>
  );
}
export function ActivitySummary({
  id,
  identifier,
  creator,
  createdAt,
  events = [],
  canAudit = false,
  activity,
}: {
  id: number;
  identifier?: string;
  creator: string;
  createdAt: string;
  events: { kind: string; actor_name: string; at: string; note?: string }[];
  canAudit?: boolean;
  activity?: {
    count: number;
    changes: { kind: string; actor_name: string; at: string; note?: string }[];
  } | null;
}) {
  const changes =
    activity?.changes ||
    events.filter((e) =>
      [
        "cancelled",
        "updated",
        "rescheduled",
        "corrected",
        "correct_completed",
        "correct",
        "undo_start",
        "start_reverted",
        "service_changed",
        "vehicle_changed",
      ].includes(e.kind),
    );
  return (
    <div className="activity-summary">
      <span>
        Agendado por <strong>{creator}</strong> em {dateTime(createdAt)}
      </span>
      {[...changes]
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
        .slice(0, 2)
        .map((e, i) => (
          <span key={i}>
            <strong>
              {actionLabel(e.kind)} por {e.actor_name}
            </strong>{" "}
            · {dateTime(e.at)}
            {e.note && <small>Motivo: {e.note}</small>}
          </span>
        ))}
      {canAudit && (activity?.count ?? changes.length) > 2 && (
        <HistoryButton id={id} identifier={identifier} />
      )}
    </div>
  );
}
