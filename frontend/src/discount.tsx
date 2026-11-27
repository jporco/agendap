import { useState } from "react";
import { send, money } from "./api";
import { Field, ErrorBox, Submit } from "./components";
import type { Appointment } from "./types";

export function Discount({
  item,
  onChange,
}: {
  item: Appointment;
  onChange: (a: Appointment) => void;
}) {
  const savedKind = item.discount_type || "none";
  const savedValue = String(item.discount_value || "0");
  const [kind, setKind] = useState(savedKind);
  const [value, setValue] = useState(savedValue);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const closed = item.status === "completed";
  const changed =
    kind !== savedKind ||
    (kind !== "none" && Number(value) !== Number(savedValue)) ||
    (kind === "none" && savedKind !== "none");

  return (
    <form
      className="discount-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!changed) {
          setError("Nenhuma alteração de desconto para aplicar.");
          return;
        }
        if (closed && reason.trim().length < 5) {
          setError("Informe o motivo da correção (mínimo 5 caracteres).");
          return;
        }
        setBusy(true);
        setError("");
        try {
          onChange(
            await send<Appointment>(`/api/appointments/${item.id}/discount/`, {
              version: item.version,
              discount_type: kind,
              discount_value: kind === "none" ? "0" : value,
              ...(closed ? { reason: reason.trim() } : {}),
            }),
          );
          setReason("");
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3>Desconto no serviço</h3>
      <p className="muted">
        Tarifa preservada: {money(item.billing?.rate || item.price)}. Desconto
        atual: {money(item.billing?.discount || "0")}. Não altera valores
        adicionais.
      </p>
      <div className="form-grid">
        <Field label="Tipo de desconto">
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="none">Sem desconto</option>
            <option value="amount">Valor em reais</option>
            <option value="percent">Porcentagem</option>
          </select>
        </Field>
        {kind !== "none" && (
          <Field label={kind === "percent" ? "Desconto (%)" : "Desconto (R$)"}>
            <input
              type="number"
              min="0"
              max={kind === "percent" ? 100 : undefined}
              step="0.01"
              required
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </Field>
        )}
      </div>
      <ErrorBox message={error} />
      {closed && changed && (
        <Field label="Motivo da correção do desconto">
          <input
            aria-label="Motivo da correção do desconto"
            minLength={5}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Ex.: ajuste após conferência"
          />
        </Field>
      )}
      <Submit busy={busy} disabled={!changed}>
        Aplicar desconto
      </Submit>
    </form>
  );
}
