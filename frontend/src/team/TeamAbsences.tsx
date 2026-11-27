import { useEffect, useState } from "react";
import { api, send } from "../api";
import { ErrorBox, Panel } from "../components";
import type { Absence } from "../calendarBlocks";
import type { Company, Tech } from "../types";
import { teamMatches } from "../teamTools";
import { AbsenceLabel } from "./AbsenceLabel";
import { TeamAbsenceEdit } from "./TeamAbsenceEdit";
import {
  TeamAbsenceForm,
  type AbsenceSeed,
} from "./TeamAbsenceForm";
import "./team.css";

export type { AbsenceSeed };

export function TeamAbsences({
  directory,
  company,
  canEdit,
  canEditAbsences = false,
  seed,
  query = "",
  onChanged,
  onSeedClear,
}: {
  directory: Tech[];
  company: Company;
  canEdit: boolean;
  canEditAbsences?: boolean;
  seed?: AbsenceSeed;
  query?: string;
  onChanged: () => void;
  onSeedClear?: () => void;
}) {
  const [rows, setRows] = useState<Absence[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [removing, setRemoving] = useState<number | null>(null);
  const [editing, setEditing] = useState<Absence | null>(null);
  const [creating, setCreating] = useState(false);
  const [createSeed, setCreateSeed] = useState<AbsenceSeed | undefined>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!canEdit) return;
    let active = true;
    setLoading(true);
    setError("");
    api<Absence[]>("/api/absences/")
      .then((data) => {
        if (active) setRows(data);
      })
      .catch((failure) => {
        if (active) setError(failure.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canEdit, revision]);

  useEffect(() => {
    if (!seed) return;
    setEditing(null);
    setCreateSeed(seed);
    setCreating(true);
  }, [seed]);

  if (!canEdit)
    return (
      <p className="muted">
        Sem permissão para gerenciar indisponibilidades e férias.
      </p>
    );

  const changed = () => {
    setRevision((value) => value + 1);
    onChanged();
  };

  function closeCreate() {
    setCreating(false);
    setCreateSeed(undefined);
    onSeedClear?.();
  }

  const shown = rows.filter((row) =>
    teamMatches(
      [
        row.technician_name,
        row.note,
        row.kind === "vacation" ? "Férias" : "Indisponível",
      ],
      query,
    ),
  );

  return (
    <section className="team-absences">
      <div className="team-absence-toolbar">
        <button
          type="button"
          className="button primary"
          disabled={busy || creating || !!editing}
          onClick={() => {
            setEditing(null);
            setCreateSeed(undefined);
            setCreating(true);
          }}
        >
          Novo período
        </button>
      </div>
      <ErrorBox message={error} />
      {error && (
        <button
          className="button secondary"
          onClick={() => setRevision((value) => value + 1)}
        >
          Recarregar períodos
        </button>
      )}
      {loading ? (
        <p role="status">Carregando períodos…</p>
      ) : (
        <ul className="team-absence-list" aria-label="Períodos registrados">
          {shown.map((row) => (
            <li key={row.id}>
              <div>
                <strong>{row.technician_name}</strong>
                <p>
                  <AbsenceLabel row={row} />
                </p>
                {row.kind === "vacation" && row.note && (
                  <small>{row.note}</small>
                )}
                <small>Registrado por {row.creator_name}</small>
              </div>
              <div className="team-remove-actions">
                {canEditAbsences && (
                  <button
                    className="text-button"
                    disabled={busy || creating || !!editing}
                    onClick={() => {
                      setRemoving(null);
                      setCreating(false);
                      setEditing(row);
                    }}
                  >
                    Editar
                  </button>
                )}
                <button
                  className="text-button danger"
                  disabled={busy || creating || !!editing}
                  onClick={async () => {
                    if (removing !== row.id) {
                      setRemoving(row.id);
                      return;
                    }
                    setBusy(true);
                    setError("");
                    try {
                      await send(
                        `/api/absences/${row.id}/`,
                        { version: row.version },
                        "DELETE",
                      );
                      setRemoving(null);
                      changed();
                    } catch (failure) {
                      setError((failure as Error).message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {removing === row.id ? "Confirmar retirada" : "Retirar"}
                </button>
                {removing === row.id && (
                  <button
                    className="text-button"
                    disabled={busy}
                    autoFocus
                    onClick={() => setRemoving(null)}
                  >
                    Manter período
                  </button>
                )}
              </div>
            </li>
          ))}
          {!shown.length && (
            <li className="muted">
              {query.trim()
                ? "Nenhum período encontrado."
                : "Nenhum período registrado."}
            </li>
          )}
        </ul>
      )}
      {creating && (
        <Panel
          title="Registrar indisponibilidade"
          subtitle="Folga, férias ou período parcial do técnico."
          className="team-absence-panel"
          onClose={closeCreate}
        >
          <div className="panel-body">
            <TeamAbsenceForm
              key={
                createSeed
                  ? `${createSeed.technician}-${createSeed.kind}-${createSeed.nonce || 0}`
                  : "new"
              }
              directory={directory}
              company={company}
              seed={createSeed}
              onSaved={() => {
                closeCreate();
                changed();
              }}
              onCancel={closeCreate}
            />
          </div>
        </Panel>
      )}
      {editing && (
        <Panel
          title="Editar indisponibilidade"
          subtitle="Corrige técnico, tipo, período e observação."
          className="team-absence-panel"
          onClose={() => setEditing(null)}
        >
          <div className="panel-body">
            <TeamAbsenceEdit
              row={editing}
              directory={directory}
              company={company}
              onSaved={() => {
                setEditing(null);
                changed();
              }}
              onCancel={() => setEditing(null)}
            />
          </div>
        </Panel>
      )}
    </section>
  );
}
