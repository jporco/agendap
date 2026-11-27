import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { send } from "./api";
import { ErrorBox, Field } from "./components";
export function ResolveIssue({
  row,
  onSaved,
  initialOpen = false,
  compact = false,
  onCancel,
  openLabel = "Resolver avaria",
  saveLabel = "Marcar resolvida",
}: {
  row: { id: number; version: number };
  initialOpen?: boolean;
  compact?: boolean;
  openLabel?: string;
  saveLabel?: string;
  onCancel?: () => void;
  onSaved: () => Promise<void>;
}) {
  const [text, setText] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [open, setOpen] = useState(initialOpen);
  if (!open)
    return (
      <div className={`fleet-issue-footer${compact ? " is-compact" : ""}`}>
        <button
          type="button"
          className="button secondary"
          onClick={() => setOpen(true)}
          aria-expanded={false}
          aria-controls={`fleet-resolution-${row.id}`}
        >
          <CheckCircle2 size={16} />
          {openLabel}
        </button>
      </div>
    );
  return (
    <form
      id={`fleet-resolution-${row.id}`}
      className={`fleet-resolution${compact ? " is-compact" : ""}`}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await send(
            `/api/fleet/issues/${row.id}/`,
            { version: row.version, state: "resolved", resolution: text },
            "PATCH",
          );
          await onSaved();
          window.dispatchEvent(new Event("fleet-alerts-changed"));
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <ErrorBox message={error} />
      <Field label="O que foi feito para resolver">
        <textarea
          aria-label="Resolução da avaria"
          placeholder="Descreva o reparo ou a providência realizada…"
          autoFocus
          rows={2}
          required
          minLength={5}
          maxLength={2000}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </Field>
      <div className="fleet-resolution-actions">
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={() => {
            setOpen(false);
            onCancel?.();
          }}
        >
          Cancelar
        </button>
        <button className="button primary" disabled={busy}>
          {busy ? "Salvando…" : saveLabel}
        </button>
      </div>
    </form>
  );
}
