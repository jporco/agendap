import { useState } from "react";
import { send } from "../api";
import { ErrorBox, Field } from "../components";
import type { Absence } from "../calendarBlocks";
import type { Company, Tech } from "../types";
import { absenceEditPlan } from "./absenceEditPlan";
import {
  absenceIntervals,
  type AbsenceKind,
  type AbsencePlan,
} from "./absenceForm";

export function TeamAbsenceEdit({
  row,
  directory,
  company,
  onSaved,
  onCancel,
}: {
  row: Absence;
  directory: Tech[];
  company: Company;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const seed = absenceEditPlan(row);
  const [plan, setPlan] = useState<Extract<AbsencePlan, { mode: "hours" }>>(
    seed.plan,
  );
  const [technician, setTechnician] = useState(seed.technician);
  const [kind, setKind] = useState<AbsenceKind>(seed.kind);
  const [note, setNote] = useState(seed.note);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="team-absence-form"
      aria-label="Editar indisponibilidade"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        setError("");
        setBusy(true);
        try {
          if (!directory.some((tech) => tech.id === Number(technician)))
            throw Error("Selecione um técnico.");
          const [interval] = absenceIntervals(plan, company);
          await send(
            `/api/absences/${row.id}/`,
            {
              version: row.version,
              technician: Number(technician),
              kind,
              note: note.trim(),
              starts_at: interval.starts_at,
              ends_at: interval.ends_at,
            },
            "PATCH",
          );
          onSaved();
        } catch (failure) {
          setError((failure as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset disabled={busy}>
        <div className="team-absence-grid">
          <Field label="Técnico">
            <select
              aria-label="Técnico"
              required
              value={technician}
              onChange={(event) => setTechnician(event.target.value)}
            >
              <option value="">Selecione</option>
              {[...directory]
                .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
                .map((tech) => (
                  <option key={tech.id} value={tech.id}>
                    {tech.name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Tipo">
            <select
              aria-label="Tipo"
              value={kind}
              onChange={(event) =>
                setKind(event.target.value as AbsenceKind)
              }
            >
              <option value="leave">Indisponível</option>
              <option value="vacation">Férias</option>
            </select>
          </Field>
          <Field label="Data de início">
            <input
              required
              type="date"
              value={plan.start}
              onChange={(event) =>
                setPlan({ ...plan, start: event.target.value })
              }
            />
          </Field>
          <Field label="Data de fim">
            <input
              required
              type="date"
              min={plan.start}
              value={plan.end}
              onChange={(event) =>
                setPlan({ ...plan, end: event.target.value })
              }
            />
          </Field>
          <Field label="Hora de início">
            <input
              required
              type="time"
              value={plan.from}
              onChange={(event) =>
                setPlan({ ...plan, from: event.target.value })
              }
            />
          </Field>
          <Field label="Hora de fim">
            <input
              required
              type="time"
              value={plan.to}
              onChange={(event) =>
                setPlan({ ...plan, to: event.target.value })
              }
            />
          </Field>
        </div>
        <Field label="Observação">
          <textarea
            aria-label="Observação"
            rows={2}
            maxLength={250}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
        <div className="team-remove-actions">
          <button className="button primary" disabled={busy}>
            {busy ? "Salvando…" : "Salvar alteração"}
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={onCancel}
          >
            Cancelar
          </button>
        </div>
      </fieldset>
      <ErrorBox message={error} />
    </form>
  );
}
