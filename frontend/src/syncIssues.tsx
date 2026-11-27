import { useState } from "react";
import { api, dateTime, money, send, statusLabels } from "./api";
import { ErrorBox, Field } from "./components";
import type { Appointment, User, Vehicle } from "./types";

type Issue = NonNullable<Appointment["sync_issues"]>[number];
const titles: Record<string, string> = {
  status: "Estado",
  technician_id: "Técnico",
  client_id: "Cliente",
  service_id: "Serviço",
  vehicle_id: "Veículo",
  starts_at: "Início agendado",
  ends_at: "Fim agendado",
  price: "Valor",
  discount_type: "Tipo de desconto",
  discount_value: "Desconto",
  resolution: "Serviço realizado",
  internal_notes: "Observações internas",
  recipient_name: "Nome do recebedor",
  recipient_document: "Documento do recebedor",
  document_type: "Tipo de documento",
  report_delivery: "Entrega ao cliente",
  description: "Descrição da foto",
  id: "Código da cobrança",
  vehicle: "Veículo",
};

function Resolution({
  item,
  issue,
  vehicles,
  onChanged,
}: {
  item: Appointment;
  issue: Issue;
  vehicles: Vehicle[];
  onChanged: (a: Appointment) => void;
}) {
  const preview = issue.details.payload_preview || {};
  const [open, setOpen] = useState(false),
    [confirm, setConfirm] = useState(false);
  const [reviewVersion, setReviewVersion] = useState(item.version);
  const declaredPhoto = issue.archive_scope === "photo";
  const canRetry = issue.can_retry && (declaredPhoto || !["cancelled", "completed"].includes(item.status));
  const [action, setAction] = useState(canRetry ? "retry" : "refresh");
  const [withoutEvidence, setWithoutEvidence] = useState<string[]>([]);
  const [reason, setReason] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, unknown>>({});
  const [correctTime, setCorrectTime] = useState(""),
    [withoutLocation, setWithoutLocation] = useState(false);
  const correcting = action === "retry" || action === "reopen";
  const completed = issue.details.requested_status === "completed";
  const editable =
    issue.kind === "transition"
      ? completed
        ? [
            "resolution",
            "internal_notes",
            "recipient_name",
            "document_type",
            "recipient_document",
            "report_delivery",
          ]
        : "vehicle" in preview
          ? ["vehicle"]
          : []
      : issue.kind === "photo"
        ? ["description"]
        : issue.kind === "collection"
          ? ["id"]
          : [];
  const labels: Record<string, string> = {
    skip_photo: "Resolver sem esta foto",
    keep_server: "Manter o servidor e arquivar a fila deste atendimento",
    retry: declaredPhoto ? "Tentar enviar a foto original" : "Receber os dados do celular",
    reopen: "Reabrir cancelado e receber os dados do celular",
    refresh: "Pedir nova tentativa e atualizar o diagnóstico",
  };
  const consequences: Record<string, string> = {
    skip_photo: "Libera somente esta foto no servidor. O atendimento e as demais fotos são preservados. Se este for o último anexo pendente, a O.S. poderá seguir sem ele.",
    keep_server: "Preserva o atendimento como está no servidor e arquiva os registros pendentes deste atendimento no celular na próxima conexão. Fotos já recebidas e os arquivos locais são preservados.",
    retry: declaredPhoto
      ? "O telefone tentará enviar o arquivo original. Se ele estiver indisponível, escolha Resolver sem esta foto."
      : "Recebe o registro do celular apesar da divergência de versão analisada. As exceções marcadas valem somente para esta operação.",
    reopen: "Reabre um atendimento cancelado que ainda não tinha execução recebida. O cancelamento permanece no histórico.",
    refresh: "Pede ao celular que tente novamente e devolva o motivo da falha, caso ela continue.",
  };
  async function save() {
    setBusy(true);
    setError("");
    try {
      await send(
        `/api/appointments/${item.id}/sync-issues/${issue.operation}/resolve/`,
        {
          version: reviewVersion,
          action,
          reason,
          confirm: true,
          overrides: correcting ? overrides : {},
          occurred_at:
            correcting && correctTime
              ? new Date(correctTime).toISOString()
              : null,
          without_location: correcting && withoutLocation,
          without_evidence: correcting && completed ? withoutEvidence : [],
        },
      );
      onChanged(await api(`/api/appointments/${item.id}/`));
      setOpen(false);
      setConfirm(false);
    } catch (failure) {
      setError((failure as Error).message);
      if ((failure as { status?: number }).status === 409) {
        try {
          const updated = await api<Appointment>(`/api/appointments/${item.id}/`);
          setReviewVersion(updated.version);
          onChanged(updated);
        } catch { /* Preserve the existing decision form during a network failure. */ }
      }
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  }
  if (!open)
    return (
      <button
        type="button"
        className="button secondary"
        onClick={() => {
          setReviewVersion(item.version);
          setOpen(true);
        }}
      >
        Analisar e resolver
      </button>
    );
  return (
    <div className="sync-resolution-form">
      <ErrorBox message={error} />
      {!confirm ? (
        <>
          <p>
            <strong>Dados atuais no servidor:</strong>{" "}
            {statusLabels[item.status]} · {dateTime(item.starts_at)} ·{" "}
            {money(item.price)}.
          </p>
          <p>
            {item.status === "cancelled"
              ? "O servidor cancelou este atendimento. Uma tentativa antiga de iniciar no celular não deve reabri-lo sem decisão explícita."
              : "Os dados locais não substituem execução, horários, valores ou regras do servidor automaticamente."}
          </p>
          {Object.keys(preview).length > 0 && (
            <dl className="sync-preview">
              {Object.entries(preview)
                .filter(([key]) => key !== "location")
                .map(([key, value]) => (
                  <div key={key}>
                    <dt>
                      {titles[key] ||
                        (key === "status"
                          ? "Etapa no celular"
                          : key === "has_signed_receipt"
                            ? "Assinatura guardada no celular"
                            : key === "checklist_answers"
                              ? "Checklist"
                              : key)}
                    </dt>
                    <dd>
                      {key === "status"
                        ? statusLabels[String(value)] || String(value)
                        : typeof value === "object"
                          ? JSON.stringify(value)
                          : typeof value === "boolean"
                            ? value
                              ? "Sim"
                              : "Não"
                            : String(value ?? "Não informado")}
                    </dd>
                  </div>
                ))}
            </dl>
          )}
          <Field label="Como resolver esta pendência">
            <select value={action} onChange={(e) => setAction(e.target.value)}>
              <option value="refresh">{labels.refresh}</option>
              {canRetry && <option value="retry">{labels.retry}</option>}
              {issue.can_retry &&
                item.status === "cancelled" &&
                !item.travel_started_at &&
                !item.work_started_at && (
                  <option value="reopen">{labels.reopen}</option>
                )}
              {declaredPhoto ? <option value="skip_photo">{labels.skip_photo}</option>
                : <option value="keep_server">{labels.keep_server}</option>}
            </select>
          </Field>
          <p className="form-note">{consequences[action]}</p>
          {correcting && (
            <>
              {editable.map((key) => (
                <Field label={titles[key]} key={key}>
                  {key === "vehicle" ? (
                    <select
                      value={String(overrides[key] ?? preview[key] ?? "")}
                      onChange={(e) =>
                        setOverrides({
                          ...overrides,
                          vehicle: e.target.value
                            ? Number(e.target.value)
                            : null,
                        })
                      }
                    >
                      <option value="">Sem veículo da empresa</option>
                      {vehicles
                        .filter((v) => v.active)
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name} · {v.plate}
                          </option>
                        ))}
                    </select>
                  ) : key === "document_type" ? (
                    <select
                      value={String(overrides[key] ?? preview[key] ?? "CPF")}
                      onChange={(e) =>
                        setOverrides({ ...overrides, [key]: e.target.value })
                      }
                    >
                      {["CPF", "CNPJ", "RG"].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  ) : key === "report_delivery" ? (
                    <select
                      value={String(overrides[key] ?? preview[key] ?? "none")}
                      onChange={(e) =>
                        setOverrides({ ...overrides, [key]: e.target.value })
                      }
                    >
                      <option value="none">Não enviar</option>
                      <option value="email">E-mail</option>
                      <option value="whatsapp">WhatsApp</option>
                    </select>
                  ) : (
                    <textarea
                      rows={
                        key === "resolution" || key === "internal_notes" ? 3 : 1
                      }
                      value={String(overrides[key] ?? preview[key] ?? "")}
                      maxLength={key === "description" ? 500 : 10000}
                      onChange={(e) =>
                        setOverrides({
                          ...overrides,
                          [key]:
                            key === "id"
                              ? Number(e.target.value)
                              : e.target.value,
                        })
                      }
                    />
                  )}
                </Field>
              ))}
              {completed &&
                preview.checklist_answers &&
                Object.entries(preview.checklist_answers).map(
                  ([key, value]) => (
                    <label className="check" key={key}>
                      <input
                        type="checkbox"
                        checked={Boolean(
                          (
                            overrides.checklist_answers as
                              Record<string, boolean> | undefined
                          )?.[key] ?? value,
                        )}
                        onChange={(e) =>
                          setOverrides({
                            ...overrides,
                            checklist_answers: {
                              ...preview.checklist_answers,
                              ...(overrides.checklist_answers as Record<
                                string,
                                boolean
                              >),
                              [key]: e.target.checked,
                            },
                          })
                        }
                      />
                      Checklist · {key}
                    </label>
                  ),
                )}
              <Field label="Corrigir horário registrado (opcional)">
                <input
                  type="datetime-local"
                  value={correctTime}
                  onChange={(e) => setCorrectTime(e.target.value)}
                />
                <small>
                  Original:{" "}
                  {issue.occurred_at
                    ? dateTime(issue.occurred_at)
                    : "não informado"}
                  . Sem alteração, mantém o horário do técnico.
                </small>
              </Field>
              {issue.kind === "transition" && (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={withoutLocation}
                    onChange={(e) => setWithoutLocation(e.target.checked)}
                  />
                  Autorizar excepcionalmente sem GPS, com motivo auditado
                </label>
              )}
              {completed && (
                <fieldset>
                  <legend>Concluir mesmo com dados faltantes</legend>
                  {Object.entries({
                    photos: "Fotos obrigatórias",
                    signature: "Assinatura",
                    document: "Documento do recebedor",
                    recipient: "Nome do recebedor",
                    checklist: "Checklist incompleto",
                  }).map(([field, label]) => (
                    <label className="check" key={field}>
                      <input type="checkbox" checked={withoutEvidence.includes(field)}
                        onChange={(e) => setWithoutEvidence((fields) => e.target.checked
                          ? [...fields, field] : fields.filter((value) => value !== field))} />
                      {label}
                    </label>
                  ))}
                </fieldset>
              )}
            </>
          )}
          <Field label="Motivo da decisão administrativa">
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              minLength={5}
              maxLength={1000}
              rows={2}
            />
          </Field>
          <div className="row-actions">
            <button
              type="button"
              className="button primary"
              disabled={reason.trim().length < 5}
              onClick={() => setConfirm(true)}
            >
              Revisar decisão
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => setOpen(false)}
            >
              Cancelar
            </button>
          </div>
        </>
      ) : (
        <>
          <h4>Confirmar decisão administrativa</h4>
          <p>
            <strong>{labels[action]}</strong>
          </p>
          <p>{reason}</p>
          <p>{consequences[action]}</p>
          {correcting && completed && withoutEvidence.length > 0 && (
            <p>{withoutEvidence.length} exceção(ões) de evidência serão registradas na auditoria.</p>
          )}
          <div className="row-actions">
            <button
              type="button"
              className="button primary"
              disabled={busy}
              onClick={() => void save()}
            >
              {busy ? "Registrando…" : "Confirmar decisão"}
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => setConfirm(false)}
            >
              Voltar
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export function SyncIssues({
  item,
  user,
  vehicles,
  onChanged,
}: {
  item: Appointment;
  user: User;
  vehicles: Vehicle[];
  onChanged: (a: Appointment) => void;
}) {
  if (!item.sync_issues?.length) return null;
  return (
    <section aria-label="Pendências de sincronização" className="sync-issues">
      <h3>Pendências de sincronização do celular</h3>
      {item.sync_issues.map((issue) => (
        <div key={issue.operation}>
          <strong>
            {issue.user} ·{" "}
            {issue.kind === "photo"
              ? "Foto"
              : issue.kind === "location"
                ? "Localização"
                : statusLabels[issue.details.requested_status] ||
                  "Registro do atendimento"}
          </strong>
          <p>{issue.message}</p>
          {issue.details.changes &&
            Object.entries(issue.details.changes).map(([key, value]) => (
              <p className="form-note" key={key}>
                <strong>{titles[key] || key} alterado:</strong> no celular{" "}
                {key === "status"
                  ? statusLabels[value.local] || value.local
                  : value.local}{" "}
                → no servidor{" "}
                {key === "status"
                  ? statusLabels[value.server] || value.server
                  : value.server}
                .
              </p>
            ))}
          <small>
            Última tentativa: {dateTime(issue.last_seen)}
            {issue.occurred_at
              ? ` · Registrado no celular: ${dateTime(issue.occurred_at)}`
              : ""}{" "}
            · Estado no servidor: {statusLabels[item.status] || item.status}
          </small>
          <p className="form-note">
            Versão do celular:{" "}
            {issue.details.ticket_version ?? "ainda não informada"} · Versão
            atual do servidor: {item.version}
            {issue.details.queued_count
              ? ` · ${issue.details.queued_count} registro(s) na fila local`
              : ""}
            .
          </p>
          {issue.resolution?.state === "pending" && (
            <p role="status">
              {issue.resolution.action === "archive"
                ? "Aguardando o celular confirmar o arquivamento."
                : "Nova tentativa autorizada. A conclusão será confirmada quando o celular reenviar o registro."}
            </p>
          )}
          {issue.resolution?.state === "failed" && (
            <p role="status">
              A tentativa autorizada ainda foi recusada. Confira o motivo acima
              e revise a decisão.
            </p>
          )}
          {user.capabilities.view_team_messages && !user.read_only && (
            <Resolution
              item={item}
              issue={issue}
              vehicles={vehicles}
              onChanged={onChanged}
            />
          )}
        </div>
      ))}
      <p className="form-note">
        Os registros permanecem no celular até recebimento confirmado ou
        arquivamento administrativo. Não limpe os dados nem reinstale.
      </p>
    </section>
  );
}
