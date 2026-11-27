import { useEffect, useMemo, useState } from "react";
import { api, send } from "../api";
import { ErrorBox, Field } from "../components";
import type { Holiday, HolidaySuggestion } from "../holidays";
import "./holidays.css";

export function TeamHolidays({
  canEdit,
  onChanged,
}: {
  canEdit: boolean;
  onChanged: () => void;
}) {
  const year = new Date().getFullYear();
  const [rows, setRows] = useState<Holiday[]>([]);
  const [suggestions, setSuggestions] = useState<HolidaySuggestion[]>([]);
  const [pick, setPick] = useState<Record<string, boolean>>({});
  const [manualDate, setManualDate] = useState("");
  const [manualName, setManualName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function reload() {
    const list = await api<Holiday[]>(
      `/api/holidays/?start=${year}-01-01&end=${year + 2}-01-01`,
    );
    setRows(list);
  }

  useEffect(() => {
    void reload().catch((e) => setError((e as Error).message));
  }, [year]);

  const pending = useMemo(
    () => suggestions.filter((s) => !s.applied && pick[s.date]),
    [suggestions, pick],
  );

  async function loadSuggestions() {
    setBusy(true);
    setError("");
    try {
      const data = await api<HolidaySuggestion[]>(
        `/api/holidays/suggestions/?years=${year},${year + 1}`,
      );
      setSuggestions(data);
      const next: Record<string, boolean> = {};
      data.forEach((row) => {
        if (!row.applied) next[row.date] = true;
      });
      setPick(next);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function applySelected() {
    if (!pending.length) return;
    setBusy(true);
    setError("");
    try {
      await send("/api/holidays/apply/", {
        items: pending.map(({ date, name, source }) => ({ date, name, source })),
      });
      await reload();
      await loadSuggestions();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function addManual() {
    if (!manualDate || !manualName.trim()) return;
    setBusy(true);
    setError("");
    try {
      await send("/api/holidays/", {
        date: manualDate,
        name: manualName.trim(),
        source: "manual",
      });
      setManualName("");
      await reload();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggle(row: Holiday) {
    setBusy(true);
    setError("");
    try {
      await send(`/api/holidays/${row.id}/`, { enabled: !row.enabled }, "PATCH");
      await reload();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: Holiday) {
    if (!window.confirm(`Remover feriado ${row.name} (${row.date})?`)) return;
    setBusy(true);
    setError("");
    try {
      await send(`/api/holidays/${row.id}/`, {}, "DELETE");
      await reload();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="team-holidays">
      <ErrorBox message={error} />
      <p className="muted">
        Feriados nacionais (BrasilAPI) + Bagé/RS. Dia sem expediente; ainda é
        possível agendar com aviso.
      </p>
      {canEdit && (
        <div className="holiday-toolbar">
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => void loadSuggestions()}
          >
            Buscar BrasilAPI ({year}/{year + 1})
          </button>
          <button
            type="button"
            className="button primary"
            disabled={busy || !pending.length}
            onClick={() => void applySelected()}
          >
            Aplicar selecionados ({pending.length})
          </button>
        </div>
      )}
      {!!suggestions.length && (
        <ul className="holiday-suggestions" aria-label="Sugestões">
          {suggestions.map((row) => (
            <li key={row.date}>
              <label>
                <input
                  type="checkbox"
                  disabled={!canEdit || row.applied || busy}
                  checked={row.applied || !!pick[row.date]}
                  onChange={(e) =>
                    setPick((p) => ({ ...p, [row.date]: e.target.checked }))
                  }
                />
                <span>
                  <strong>{row.date}</strong> · {row.name}
                  <small>
                    {" "}
                    · {row.source}
                    {row.applied ? " · já aplicado" : ""}
                  </small>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <div className="holiday-manual">
          <Field label="Data">
            <input
              type="date"
              value={manualDate}
              onChange={(e) => setManualDate(e.target.value)}
            />
          </Field>
          <Field label="Nome do feriado">
            <input
              value={manualName}
              maxLength={120}
              placeholder="Ex.: Ponto facultativo municipal"
              onChange={(e) => setManualName(e.target.value)}
            />
          </Field>
          <button
            type="button"
            className="button primary"
            disabled={busy || !manualDate || !manualName.trim()}
            onClick={() => void addManual()}
          >
            Incluir manual
          </button>
        </div>
      )}
      <ul className="holiday-list" aria-label="Feriados aplicados">
        {rows.map((row) => (
          <li key={row.id} className={row.enabled ? "" : "is-off"}>
            <span>
              <strong className="holiday-glow">{row.date}</strong> · {row.name}
              <small> · {row.source}</small>
            </span>
            {canEdit && (
              <span className="holiday-actions">
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={() => void toggle(row)}
                >
                  {row.enabled ? "Desativar" : "Ativar"}
                </button>
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={() => void remove(row)}
                >
                  Remover
                </button>
              </span>
            )}
          </li>
        ))}
        {!rows.length && <li className="muted">Nenhum feriado cadastrado.</li>}
      </ul>
    </section>
  );
}
