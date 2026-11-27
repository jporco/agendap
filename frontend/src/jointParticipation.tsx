import { useState, useRef } from "react";
import { send, dateTime } from "./api";
import { Field, ErrorBox } from "./components";
import type { Appointment, User } from "./types";
export function JointParticipation({
  item,
  user,
  onChanged,
}: {
  item: Appointment;
  user: User;
  onChanged: (job: Appointment) => void;
}) {
  const requestId = useRef(crypto.randomUUID());
  const [open, setOpen] = useState(false),
    [note, setNote] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  if (item.execution_mode !== "joint") return null;
  const people = item.joint_participants || [],
    me = people.find((person) => person.user === user.id),
    active = people.filter((person) => !person.ended_at);
  const canLeave =
    user.capabilities.execute_appointments &&
    me &&
    !me.ended_at &&
    active.length > 1 &&
    ["working", "traveling", "paused"].includes(item.status);
  return (
    <section className="joint-participation">
      <h3>Participação da equipe</h3>
      <dl>
        {people.map((person) => (
          <div key={person.user}>
            <dt>{person.name}</dt>
            <dd>
              {person.ended_at ? (
                <>
                  Participação encerrada · {dateTime(person.ended_at)}
                  {person.note && <p>{person.note}</p>}
                </>
              ) : (
                "Participando"
              )}
            </dd>
          </div>
        ))}
      </dl>
      {canLeave && !open && (
        <button className="button secondary" onClick={() => setOpen(true)}>
          Encerrar minha participação
        </button>
      )}
      {canLeave && open && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              const job = await send<Appointment>(
                `/api/appointments/${item.id}/leave-joint/`,
                { version: item.version, request_id: requestId.current, note },
              );
              onChanged(job);
              setOpen(false);
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <p>A equipe continuará na mesma O.S., sem duplicar a cobrança.</p>
          <Field label="Motivo da saída">
            <textarea
              required
              minLength={5}
              maxLength={2000}
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          <ErrorBox message={error} />
          <div className="form-actions">
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              Voltar
            </button>
            <button className="button primary" disabled={busy}>
              Encerrar participação
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
