import { useEffect, useState } from "react";
import { api, dateKey, dateTime, send, time } from "./api";
import { ErrorBox, Field, Panel } from "./components";
import { DayShiftButtons, EndClock, useShiftSelection } from "./dayShift";
import { DurationPicker } from "./duration";
import type { Hours } from "./schedule";
import type { Tech, Company } from "./types";

export type Reservation = {
  id: number;
  version: number;
  technician: number;
  technician_name: string;
  technician_color?: string;
  created_by: number;
  creator_name: string;
  created_at: string;
  starts_at: string;
  ends_at: string;
  note?: string;
};
export type Absence = {
  id: number;
  version: number;
  technician: number;
  technician_name: string;
  creator_name: string;
  kind: string;
  note: string;
  starts_at: string;
  ends_at: string;
};
export type HolidayBlock = {
  id: number;
  date: string;
  name: string;
  source: string;
  enabled: boolean;
};
export type CalendarBlocks = {
  reservations: Reservation[];
  absences: Absence[];
  holidays?: HolidayBlock[];
};
export const emptyBlocks: CalendarBlocks = {
  reservations: [],
  absences: [],
  holidays: [],
};
/** Clip cross-day periods to one day without losing the original record. */
export function absencesOnDay(absences: Absence[], day: string) {
  const start = new Date(`${day}T00:00:00`),
    end = new Date(start);
  end.setDate(end.getDate() + 1);
  return absences
    .filter((a) => intersects(a, start, end))
    .map((a) => ({
      ...a,
      starts_at: new Date(
        Math.max(+start, +new Date(a.starts_at)),
      ).toISOString(),
      ends_at: new Date(Math.min(+end, +new Date(a.ends_at))).toISOString(),
    }));
}
export const intersects = (
  a: { starts_at: string; ends_at: string },
  start: Date,
  end: Date,
) => new Date(a.starts_at) < end && new Date(a.ends_at) > start;
export function absentDuring(
  absences: Absence[],
  technician: number,
  start: Date,
  end: Date,
) {
  return absences.filter(
    (a) => a.technician === technician && intersects(a, start, end),
  );
}
export function fullDayAbsent(
  absences: Absence[],
  technician: number,
  day: string,
) {
  const start = new Date(day + "T00:00:00"),
    end = new Date(start);
  end.setDate(end.getDate() + 1);
  let until = start.getTime();
  for (const a of absentDuring(absences, technician, start, end).sort((a, b) =>
    a.starts_at.localeCompare(b.starts_at),
  )) {
    if (new Date(a.starts_at).getTime() > until) return false;
    until = Math.max(until, new Date(a.ends_at).getTime());
  }
  return until >= end.getTime();
}

export function ReserveDialog({
  seed,
  hours,
  row,
  technicians = [],
  onClose,
  onSaved,
}: {
  seed: { technician: Pick<Tech, "id" | "name">; date: string };
  hours?: Hours | null;
  row?: Reservation;
  technicians?: Tech[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const initial = new Date(seed.date);
  const initialDuration = row
    ? Math.round((Date.parse(row.ends_at) - Date.parse(row.starts_at)) / 60000)
    : 60;
  const [day, setDay] = useState(dateKey(initial)),
    [start, setStart] = useState(time(initial.toISOString())),
    [duration, setDuration] = useState(initialDuration),
    [note, setNote] = useState(row?.note || ""),
    [technician, setTechnician] = useState(seed.technician.id);
  const shift = useShiftSelection(
    day,
    { start: time(initial.toISOString()), duration: initialDuration },
    hours,
    (nextStart, minutes) => {
      setStart(nextStart);
      setDuration(minutes);
    },
  );
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <Panel
      title={row ? "Editar reserva" : "Reservar horário"}
      subtitle={seed.technician.name}
      onClose={onClose}
    >
      <form
        className="panel-body"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            const from = new Date(`${day}T${start}:00`),
              until = new Date(from.getTime() + duration * 60000);
            if (!(until > from))
              throw Error("O fim deve ser depois do início.");
            await send(
              row ? `/api/reservations/${row.id}/` : "/api/reservations/",
              {
                ...(row ? { version: row.version } : {}),
                technician,
                starts_at: from.toISOString(),
                ends_at: until.toISOString(),
                note: note.trim(),
              },
              row ? "PATCH" : "POST",
            );
            onSaved();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="form-grid">
          {row && technicians.length > 0 && (
            <Field label="Técnico da reserva">
              <select
                value={technician}
                disabled={busy}
                onChange={(e) => setTechnician(Number(e.target.value))}
              >
                {technicians.map((tech) => (
                  <option key={tech.id} value={tech.id}>
                    {tech.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Data da reserva">
            <input
              type="date"
              required
              value={day}
              onChange={(e) => setDay(e.target.value)}
            />
          </Field>
          <Field label="Início da reserva">
            <input
              type="time"
              required
              value={start}
              onChange={(e) => shift.manual(e.target.value, duration)}
            />
          </Field>
          <Field label="Duração prevista">
            <DurationPicker
              value={duration}
              disabled={busy}
              onChange={(minutes) => shift.manual(start, minutes)}
            />
            <EndClock date={day} start={start} duration={duration} />
            <DayShiftButtons
              morning={shift.morning}
              afternoon={shift.afternoon}
              morningAvailable={shift.morningAvailable}
              afternoonAvailable={shift.afternoonAvailable}
              disabled={busy}
              onToggle={shift.toggle}
            />
          </Field>
          <Field label="Motivo" full>
            <textarea
              aria-label="Motivo"
              required
              rows={2}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
        </div>
        {shift.error && <p className="warning">{shift.error}</p>}
        <p className="muted">
          A reserva permanece até ser usada em um atendimento ou liberada. Ela
          não cria uma ordem de serviço.
        </p>
        <ErrorBox message={error} />
        <button className="button primary" disabled={busy}>
          {row ? "Salvar reserva" : "Confirmar reserva"}
        </button>
      </form>
    </Panel>
  );
}

export function ReservationDialog({
  row,
  canCreate,
  canReserve,
  onBook,
  onClose,
  onReleased,
  hours,
  technicians,
}: {
  row: Reservation;
  canCreate: boolean;
  canReserve: boolean;
  onBook: () => void;
  onClose: () => void;
  onReleased: () => void;
  hours?: Hours | null;
  technicians?: Tech[];
}) {
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  if (editing)
    return (
      <ReserveDialog
        row={row}
        seed={{
          technician: { id: row.technician, name: row.technician_name },
          date: row.starts_at,
        }}
        hours={hours}
        technicians={technicians}
        onClose={() => setEditing(false)}
        onSaved={onReleased}
      />
    );
  return (
    <Panel
      title="Horário reservado"
      subtitle={row.technician_name}
      onClose={onClose}
    >
      <div className="panel-body">
        <p>
          {dateTime(row.starts_at)} — {time(row.ends_at)}
        </p>
        {row.note && <p>{row.note}</p>}
        <p>
          Reservado por <strong>{row.creator_name}</strong> em{" "}
          {dateTime(row.created_at)}.
        </p>
        <ErrorBox message={error} />
        <div className="detail-actions">
          {canReserve && !confirm && (
            <button
              className="button secondary"
              onClick={() => setEditing(true)}
            >
              Editar reserva
            </button>
          )}
          {canCreate && canReserve && !confirm && (
            <button className="button primary" onClick={onBook}>
              Agendar neste horário
            </button>
          )}
          {canReserve && (
            <button
              className="button danger"
              disabled={busy}
              onClick={async () => {
                if (!confirm) {
                  setConfirm(true);
                  return;
                }
                setBusy(true);
                try {
                  await send(
                    `/api/reservations/${row.id}/`,
                    { version: row.version },
                    "DELETE",
                  );
                  onReleased();
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {confirm
                ? "Confirmar cancelamento da reserva"
                : "Cancelar reserva"}
            </button>
          )}
          {confirm && (
            <button
              className="button secondary"
              onClick={() => setConfirm(false)}
            >
              Voltar
            </button>
          )}
        </div>
        {confirm && (
          <p className="warning">
            A reserva será liberada. Se foi criada por outra pessoa, ela será
            notificada sobre quem cancelou.
          </p>
        )}
      </div>
    </Panel>
  );
}

export function AbsencesPage({
  directory,
  company,
  canEdit,
  onChanged,
}: {
  directory: Tech[];
  company: Company;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [rows, setRows] = useState<Absence[]>([]),
    [tech, setTech] = useState(""),
    [kind, setKind] = useState("leave"),
    [start, setStart] = useState(dateKey(new Date())),
    [end, setEnd] = useState(dateKey(new Date())),
    [preset, setPreset] = useState("day"),
    [from, setFrom] = useState(company.week_start?.slice(0, 5) || "08:00"),
    [to, setTo] = useState(company.week_end?.slice(0, 5) || "19:00"),
    [days, setDays] = useState([0, 1, 2, 3, 4, 5, 6]),
    [note, setNote] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [removing, setRemoving] = useState<number | null>(null);
  const load = () =>
    api<Absence[]>("/api/absences/")
      .then(setRows)
      .catch((e) => setError(e.message));
  useEffect(() => {
    void load();
  }, []);
  const users = [...directory].sort((a, b) =>
    a.name.localeCompare(b.name, "pt-BR"),
  );
  return (
    <section className="availability-page">
      <p className="muted">
        Dias inteiros ficam ocultos na agenda quando não há atendimentos;
        períodos parciais são sinalizados como indisponíveis. Agendamentos
        existentes são preservados.
      </p>
      <ErrorBox message={error} />
      {canEdit && (
        <form
          className="availability-form"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              const first = new Date(start + "T00:00:00"),
                last = new Date(end + "T00:00:00");
              if (
                last < first ||
                last.getTime() - first.getTime() > 365 * 86400000
              )
                throw Error(
                  "Escolha até um ano de datas, com fim após o início.",
                );
              const intervals = [];
              if (preset === "day" && days.length === 7) {
                const finish = new Date(last);
                finish.setDate(finish.getDate() + 1);
                intervals.push({
                  starts_at: first.toISOString(),
                  ends_at: finish.toISOString(),
                });
              } else
                for (
                  let day = new Date(first);
                  day <= last;
                  day.setDate(day.getDate() + 1)
                ) {
                  if (!days.includes(day.getDay())) continue;
                  const key = dateKey(day),
                    a = new Date(
                      `${key}T${preset === "day" ? "00:00" : from}:00`,
                    ),
                    b =
                      preset === "day"
                        ? new Date(a)
                        : new Date(`${key}T${to}:00`);
                  if (preset === "day") b.setDate(b.getDate() + 1);
                  if (b <= a) throw Error("O fim deve ser depois do início.");
                  intervals.push({
                    starts_at: a.toISOString(),
                    ends_at: b.toISOString(),
                  });
                }
              if (!intervals.length)
                throw Error(
                  "Marque ao menos um dia da semana dentro do período.",
                );
              await send("/api/absences/", {
                technician: Number(tech),
                kind,
                note,
                intervals,
              });
              await load();
              onChanged();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="form-grid">
            <Field label="Técnico / usuário">
              <select
                required
                value={tech}
                onChange={(e) => setTech(e.target.value)}
              >
                <option value="">Selecione</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Tipo de ausência">
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="leave">Folga</option>
                <option value="vacation">Férias</option>
              </select>
            </Field>
            <Field label="De">
              <input
                required
                type="date"
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
            </Field>
            <Field label="Até (inclusive)">
              <input
                required
                type="date"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
              />
            </Field>
            <Field label="Período do dia">
              <select
                value={preset}
                onChange={(e) => {
                  const p = e.target.value;
                  setPreset(p);
                  if (p === "morning") {
                    setFrom(company.week_start?.slice(0, 5) || "08:00");
                    setTo("12:00");
                  }
                  if (p === "afternoon") {
                    setFrom("13:00");
                    setTo(company.week_end?.slice(0, 5) || "19:00");
                  }
                }}
              >
                <option value="day">Dia inteiro (manhã e tarde)</option>
                <option value="morning">Manhã</option>
                <option value="afternoon">Tarde</option>
                <option value="custom">Horas personalizadas</option>
              </select>
            </Field>
            {preset !== "day" && (
              <>
                <Field label="Ausente a partir de">
                  <input
                    required
                    type="time"
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                  />
                </Field>
                <Field label="Ausente até">
                  <input
                    required
                    type="time"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                  />
                </Field>
              </>
            )}
            <Field label="Observação">
              <input
                maxLength={250}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
          </div>
          <div className="business-days-selection">
            {[
              "Domingo",
              "Segunda",
              "Terça",
              "Quarta",
              "Quinta",
              "Sexta",
              "Sábado",
            ].map((name, i) => (
              <label className="checkbox-line" key={i}>
                <input
                  type="checkbox"
                  checked={days.includes(i)}
                  onChange={(e) =>
                    setDays(
                      e.target.checked
                        ? [...days, i]
                        : days.filter((d) => d !== i),
                    )
                  }
                />
                {name}
              </label>
            ))}
          </div>
          <button className="button primary" disabled={busy}>
            Registrar folga / férias
          </button>
        </form>
      )}
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Técnico / usuário</th>
              <th>Ausência</th>
              <th>Período</th>
              <th>Registrado por</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>{row.technician_name}</td>
                <td>
                  {row.kind === "vacation" ? "Férias" : "Folga"}
                  <small>{row.note}</small>
                </td>
                <td>
                  {dateTime(row.starts_at)} — {dateTime(row.ends_at)}
                </td>
                <td>{row.creator_name}</td>
                <td>
                  {canEdit && (
                    <button
                      className="text-button danger"
                      onClick={async () => {
                        if (removing !== row.id) {
                          setRemoving(row.id);
                          return;
                        }
                        try {
                          await send(
                            `/api/absences/${row.id}/`,
                            { version: row.version },
                            "DELETE",
                          );
                          setRemoving(null);
                          await load();
                          onChanged();
                        } catch (e) {
                          setError((e as Error).message);
                        }
                      }}
                    >
                      {removing === row.id ? "Confirmar retirada" : "Retirar"}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
