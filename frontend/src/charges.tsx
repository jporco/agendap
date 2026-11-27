import { useState, useRef } from "react";
import type { Appointment, User } from "./types";
import { send, money } from "./api";
import { ErrorBox } from "./components";

type Charge = Appointment["charges"][number];

function newRequestId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export function Charges({
  item,
  user,
  onChanged,
}: {
  item: Appointment;
  user: User;
  onChanged: (item: Appointment) => void;
}) {
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [needReason, setNeedReason] = useState(false);
  const [collected, setCollected] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [editAmount, setEditAmount] = useState("");
  const closed = ["completed", "cancelled"].includes(item.status);
  const canCorrect =
    item.status === "completed" &&
    !!user.capabilities.edit_completed_appointments;
  const requestId = useRef(newRequestId());
  const reasonRef = useRef<HTMLInputElement>(null);

  function requireReason(): string | null {
    if (!canCorrect) return null;
    const note = reason.trim();
    if (note.length >= 5) return note;
    setNeedReason(true);
    setError("Informe o motivo da correção (mínimo 5 caracteres).");
    queueMicrotask(() => reasonRef.current?.focus());
    return null;
  }

  async function save(data: Record<string, unknown>) {
    const note = requireReason();
    if (canCorrect && note === null) return;
    setBusy(true);
    setError("");
    try {
      const updated = await send<Appointment>(
        `/api/appointments/${item.id}/charges/`,
        {
          version: item.version,
          request_id: requestId.current,
          ...(note ? { reason: note } : {}),
          ...data,
        },
      );
      onChanged(updated);
      setLabel("");
      setAmount("");
      setCollected(false);
      setEditId(null);
      setEditAmount("");
      setNeedReason(false);
      requestId.current = newRequestId();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const canEdit = (c: Charge) =>
    (!closed && !c.collected && user.capabilities.edit_charges) || canCorrect;
  const canConfirm = (c: Charge) =>
    (!closed && !c.collected && user.capabilities.confirm_collection) ||
    (canCorrect && !c.collected);

  return (
    <section className="charges-list">
      <h3>Valores adicionais a cobrar</h3>
      <ErrorBox message={error} />
      {canCorrect &&
        (needReason ||
          !!reason.trim() ||
          editId !== null ||
          !!label.trim() ||
          Number(amount) > 0) && (
          <label className="values-reason">
            Motivo da correção dos valores
            <input
              ref={reasonRef}
              aria-label="Motivo da correção dos valores"
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ex.: cobrança informada pelo técnico após a conclusão"
            />
          </label>
        )}
      {(item.charges || []).map((c) => (
        <div className="charge-row" key={c.id}>
          <strong>{c.label}</strong>
          {editId === c.id ? (
            <span className="charge-edit">
              <input
                aria-label={`Novo valor de ${c.label}`}
                type="number"
                min="0.01"
                step="0.01"
                value={editAmount}
                onChange={(e) => setEditAmount(e.target.value)}
                disabled={busy}
              />
              <button
                type="button"
                className="button secondary compact"
                disabled={busy || Number(editAmount) <= 0}
                onClick={() =>
                  void save({
                    id: c.id,
                    amount: String(editAmount).replace(",", "."),
                  })
                }
              >
                Salvar
              </button>
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => setEditId(null)}
              >
                Cancelar
              </button>
            </span>
          ) : (
            <>
              <span className="money-figure">{money(c.amount)}</span>
              <span>{c.collected ? "Recebido" : c.not_received_at ? "Não recebido" : "A cobrar"}</span>
            </>
          )}
          {editId !== c.id && canConfirm(c) && (
            <button
              type="button"
              className="button secondary compact"
              disabled={busy}
              onClick={() => {
                if (window.confirm(`Confirmar recebimento de ${money(c.amount)}?`))
                  void save({ id: c.id, collected: true });
              }}
            >
              Confirmar recebimento
            </button>
          )}
          {editId !== c.id && canEdit(c) && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => {
                setEditId(c.id);
                setEditAmount(String(c.amount));
                setError("");
              }}
            >
              Editar valor
            </button>
          )}
        </div>
      ))}
      {((!closed && user.capabilities.add_charges) || canCorrect) && (
        <div className="charge-form">
          <input
            aria-label="Descrição do valor adicional"
            placeholder="O que deve ser cobrado"
            maxLength={200}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <input
            aria-label="Valor adicional"
            type="number"
            min="0.01"
            step="0.01"
            placeholder="Valor R$"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <button
            type="button"
            className="button secondary"
            disabled={busy || !label.trim() || Number(amount) <= 0}
            onClick={() =>
              void save({ label, amount, ...(canCorrect ? { collected } : {}) })
            }
          >
            Adicionar cobrança
          </button>
        </div>
      )}
      {canCorrect && (
        <label className="values-check">
          <input
            type="checkbox"
            checked={collected}
            onChange={(e) => setCollected(e.target.checked)}
          />{" "}
          Valor adicional já recebido pelo técnico
        </label>
      )}
    </section>
  );
}
