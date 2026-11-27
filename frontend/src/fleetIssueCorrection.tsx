import { useState } from "react";
import { send } from "./api";
import { ErrorBox, Field } from "./components";

export function FleetIssueCorrection({
  row,
  onSaved,
}: {
  row: {
    id: number;
    version: number;
    description: string;
    state: string;
    resolution: string;
  };
  onSaved: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false);
  const [description, setDescription] = useState(row.description);
  const [resolution, setResolution] = useState(row.resolution);
  const [reopen, setReopen] = useState(false),
    [reason, setReason] = useState("");
  const [error, setError] = useState("");
  if (!open)
    return (
      <button
        type="button"
        className="button secondary"
        onClick={() => setOpen(true)}
      >
        Corrigir / reabrir
      </button>
    );
  return (
    <form
      className="fleet-correction"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await send(
            `/api/fleet/issues/${row.id}/`,
            {
              version: row.version,
              description,
              reason,
              ...(row.state === "resolved"
                ? {
                    state: reopen ? "pending" : "resolved",
                    resolution: reopen ? "" : resolution,
                  }
                : {}),
            },
            "PATCH",
          );
          await onSaved();
          setOpen(false);
          window.dispatchEvent(new Event("fleet-alerts-changed"));
        } catch (error) {
          setError((error as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <ErrorBox message={error} />
      <Field label="Observação / descrição do problema">
        <textarea
          required
          minLength={5}
          maxLength={2000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </Field>
      {row.state === "resolved" && (
        <>
          <label>
            <input
              type="checkbox"
              checked={reopen}
              onChange={(e) => setReopen(e.target.checked)}
            />{" "}
            Reabrir problema
          </label>
          {!reopen && (
            <Field label="Correção da resolução">
              <textarea
                required
                minLength={5}
                maxLength={2000}
                value={resolution}
                onChange={(e) => setResolution(e.target.value)}
              />
            </Field>
          )}
        </>
      )}
      <Field label="Motivo da correção">
        <textarea
          required
          minLength={5}
          maxLength={2000}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      <div className="fleet-resolution-actions">
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={() => setOpen(false)}
        >
          Cancelar
        </button>
        <button className="button primary" disabled={busy}>
          Salvar correção
        </button>
      </div>
    </form>
  );
}

export function FleetObservationCorrection({
  issue,
  occurrence,
  notes,
  onSaved,
}: {
  issue: { id: number; version: number };
  occurrence: number;
  notes: string;
  onSaved: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false),
    [text, setText] = useState(notes),
    [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  if (!open)
    return (
      <button
        type="button"
        className="text-button"
        onClick={() => setOpen(true)}
      >
        Corrigir observação
      </button>
    );
  return (
    <form
      className="fleet-correction"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await send(
            `/api/fleet/issues/${issue.id}/`,
            { version: issue.version, occurrence, observation: text, reason },
            "PATCH",
          );
          await onSaved();
          setOpen(false);
        } catch (error) {
          setError((error as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <ErrorBox message={error} />
      <Field label="Observação revisada">
        <textarea
          maxLength={2000}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </Field>
      <Field label="Motivo da revisão">
        <textarea
          required
          minLength={5}
          maxLength={2000}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      <div className="fleet-resolution-actions">
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={() => setOpen(false)}
        >
          Cancelar
        </button>
        <button className="button primary" disabled={busy}>
          Salvar revisão
        </button>
      </div>
    </form>
  );
}
