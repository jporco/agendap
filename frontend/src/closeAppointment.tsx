import { ExecutionPhotos } from "./executionPhotos";
import { useState } from "react";
import { send } from "./api";
import { ErrorBox, Field, Panel, Signature, Submit } from "./components";
import type { Appointment } from "./types";

export function CloseAppointment({
  item: initialItem,
  imageCount: initialImageCount,
  onClose,
  onSaved,
}: {
  item: Appointment;
  imageCount: number;
  onClose: () => void;
  onSaved: (item: Appointment) => void;
}) {
  const [item, setItem] = useState(initialItem);
  const [imageCount, setImageCount] = useState(initialImageCount);
  const [photosPending, setPhotosPending] = useState(false);
  const rules = item.completion_requirements;
  const needsSignature = rules?.require_signature !== false;
  const needsDocument = rules?.require_recipient_document === true;
  const minimum = rules?.minimum_photos ?? 1;
  const checks = rules?.checklist || [];
  const openCharges = (item.charges || []).filter(
    (row) => !row.collected && !row.not_received_at,
  ).length;
  const [resolution, setResolution] = useState("");
  const [notes, setNotes] = useState("");
  const [recipient, setRecipient] = useState("");
  const [docType, setDocType] = useState("CPF");
  const [document, setDocument] = useState("");
  const [signature, setSignature] = useState("");
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <Panel
      title={`Fechar atendimento #${item.identifier || item.id}`}
      subtitle={item.client_name}
      onClose={onClose}
      wide
    >
      <form
        className="panel-body closure-form"
        onSubmit={async (event) => {
          event.preventDefault();
          for (const check of checks) {
            if (
              !(check.id in answers) ||
              (check.required && answers[check.id] !== true)
            ) {
              setError(`Checklist pendente: ${check.label}`);
              return;
            }
          }
          setBusy(true);
          setError("");
          try {
            onSaved(
              await send<Appointment>(`/api/appointments/${item.id}/close/`, {
                version: item.version,
                resolution,
                internal_notes: notes,
                recipient_name: recipient,
                document_type: document ? docType : "",
                recipient_document: document,
                signature: needsSignature ? signature : "",
                checklist_answers: answers,
              }),
            );
          } catch (failure) {
            setError((failure as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <ErrorBox message={error} />
        <ExecutionPhotos
          item={item}
          onUpdated={setItem}
          onPending={setPhotosPending}
          onCount={setImageCount}
        />
        <Field label="Serviço realizado">
          <textarea
            required
            minLength={5}
            maxLength={20000}
            rows={3}
            value={resolution}
            onChange={(event) => setResolution(event.target.value)}
          />
        </Field>
        <Field
          label="Observações internas"
          hint="Não entra na O.S. do cliente."
        >
          <textarea
            maxLength={20000}
            rows={2}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </Field>
        <Field label="Nome de quem recebeu">
          <input
            required
            minLength={2}
            maxLength={150}
            value={recipient}
            onChange={(event) => setRecipient(event.target.value)}
          />
        </Field>
        <div className="form-grid">
          <Field label="Tipo de documento">
            <select
              value={docType}
              onChange={(event) => setDocType(event.target.value)}
            >
              <option>CPF</option>
              <option>RG</option>
              <option>CNPJ</option>
            </select>
          </Field>
          <Field
            label="Documento do recebedor"
            hint={needsDocument ? "Obrigatório" : "Opcional"}
          >
            <input
              required={needsDocument}
              value={document}
              onChange={(event) => setDocument(event.target.value)}
            />
          </Field>
        </div>
        {minimum > 0 && (
          <p className="muted">
            Fotos recebidas: {imageCount}. Mínimo: {minimum}.
          </p>
        )}
        {openCharges > 0 && (
          <p className="muted">
            Valores extras sem confirmação: {openCharges}.
          </p>
        )}
        {checks.map((check) => (
          <Field
            key={check.id}
            label={check.label + (check.required ? " (obrigatório)" : "")}
          >
            <select
              required
              value={check.id in answers ? String(answers[check.id]) : ""}
              onChange={(event) =>
                setAnswers({
                  ...answers,
                  [check.id]: event.target.value === "true",
                })
              }
            >
              <option value="">Selecione</option>
              <option value="true">Sim</option>
              <option value="false">Não</option>
            </select>
          </Field>
        ))}
        {needsSignature && <Signature onChange={setSignature} />}
        <div className="form-footer">
          <button
            type="button"
            className="button secondary"
            onClick={onClose}
            disabled={busy}
          >
            Voltar
          </button>
          <button
            className="button primary"
            disabled={busy || photosPending || (needsSignature && !signature)}
          >
            {busy ? "Salvando…" : "Fechar atendimento"}
          </button>
        </div>
      </form>
    </Panel>
  );
}
