import { useState } from "react";
import { dateKey, send } from "../api";
import { ErrorBox, Field } from "../components";
import type { Company, Tech } from "../types";
import {
  absenceIntervals,
  absenceShiftPeriods,
  newAbsencePlan,
  type AbsenceKind,
  type AbsencePlan,
} from "./absenceForm";

export type AbsenceSeed = { technician: number; kind: AbsenceKind; nonce?: number };

const weekdays = [
  "Domingo",
  "Segunda",
  "Terça",
  "Quarta",
  "Quinta",
  "Sexta",
  "Sábado",
];

export function TeamAbsenceForm({
  directory,
  company,
  seed,
  onSaved,
  onCancel,
}: {
  directory: Tech[];
  company: Company;
  seed?: AbsenceSeed;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const [plan, setPlan] = useState<AbsencePlan>({ mode: "" });
  const [technician, setTechnician] = useState(
    seed ? String(seed.technician) : "",
  );
  const [kind, setKind] = useState<AbsenceKind>(seed?.kind || "leave");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="team-absence-form"
      aria-label="Registrar indisponibilidade"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        setError("");
        setBusy(true);
        try {
          if (!directory.some((tech) => tech.id === Number(technician)))
            throw Error("Selecione um técnico.");
          await send("/api/absences/", {
            technician: Number(technician),
            kind,
            note: note.trim(),
            intervals: absenceIntervals(plan, company),
          });
          setPlan({ mode: "" });
          setNote("");
          onSaved();
        } catch (failure) {
          setError((failure as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset disabled={busy}>
        <Field label="Modo">
          <select
            aria-label="Modo"
            required
            value={plan.mode}
            onChange={(event) => {
              setPlan(
                newAbsencePlan(
                  event.target.value as AbsencePlan["mode"],
                  dateKey(new Date()),
                ),
              );
              setError("");
            }}
          >
            <option value="">Selecione como registrar</option>
            <option value="days">Dias inteiros</option>
            <option value="weekly">Dias da semana no período</option>
            <option value="hours">Data e hora de início e fim</option>
            <option value="shift">Um dia: manhã ou tarde</option>
          </select>
        </Field>
        {plan.mode && (
          <>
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
              {plan.mode === "shift" ? (
                <>
                  <Field label="Dia">
                    <input
                      required
                      type="date"
                      value={plan.day}
                      onChange={(event) =>
                        setPlan({ ...plan, day: event.target.value })
                      }
                    />
                  </Field>
                  <Field label="Turno">
                    <select
                      aria-label="Turno"
                      value={plan.shift}
                      onChange={(event) =>
                        setPlan({
                          ...plan,
                          shift: event.target.value as "morning" | "afternoon",
                        })
                      }
                    >
                      <option value="morning">Manhã</option>
                      <option value="afternoon">Tarde</option>
                    </select>
                    <small>
                      {absenceShiftPeriods(plan.day, company, plan.shift)
                        .map((p) => `${p.open} — ${p.close}`)
                        .join(" · ") || "Sem expediente neste turno"}
                    </small>
                  </Field>
                </>
              ) : (
                <>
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
                  <Field
                    label={
                      plan.mode === "hours"
                        ? "Data de fim"
                        : "Data de fim (inclusive)"
                    }
                  >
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
                </>
              )}
              {plan.mode === "weekly" && (
                <Field label="Período em cada dia selecionado">
                  <select
                    aria-label="Período em cada dia selecionado"
                    value={plan.wholeDay ? "day" : "hours"}
                    onChange={(event) =>
                      setPlan({
                        ...plan,
                        wholeDay: event.target.value === "day",
                      })
                    }
                  >
                    <option value="day">Dia inteiro</option>
                    <option value="hours">Horas definidas</option>
                  </select>
                </Field>
              )}
              {(plan.mode === "hours" ||
                (plan.mode === "weekly" && !plan.wholeDay)) && (
                <>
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
                </>
              )}
            </div>
            {plan.mode === "weekly" && (
              <div
                className="team-weekdays"
                role="group"
                aria-label="Dias da semana"
              >
                {weekdays.map((day, index) => (
                  <label className="checkbox-line" key={day}>
                    <input
                      type="checkbox"
                      checked={plan.days.includes(index)}
                      onChange={(event) =>
                        setPlan({
                          ...plan,
                          days: event.target.checked
                            ? [...plan.days, index]
                            : plan.days.filter((value) => value !== index),
                        })
                      }
                    />
                    {day}
                  </label>
                ))}
              </div>
            )}
            <Field label="Observação">
              <textarea
                aria-label="Observação"
                rows={2}
                maxLength={250}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </Field>
          </>
        )}
        <div className="team-remove-actions">
          {plan.mode && (
            <button className="button primary" disabled={busy}>
              {busy ? "Registrando…" : "Registrar período"}
            </button>
          )}
          {onCancel && (
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={onCancel}
            >
              Cancelar
            </button>
          )}
        </div>
      </fieldset>
      <ErrorBox message={error} />
    </form>
  );
}
