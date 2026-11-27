import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { ErrorBox } from "../components";
import {
  isChecked,
  toggle,
  type Dimension,
  type Selection,
} from "./filters";

type Options = {
  results: { id: number; label: string }[];
  count: number;
  page: number;
  pages: number;
};

export function PickerDialog({
  title,
  hint,
  dimension,
  start,
  end,
  status,
  initial,
  onApply,
  onClose,
}: {
  title: string;
  hint?: string;
  dimension: Dimension;
  start: string;
  end: string;
  status: string;
  initial: Selection;
  onApply: (value: Selection) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Selection>(initial);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Options | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!start || !end || start > end) return;
    const controller = new AbortController();
    setLoading(true);
    setData(null);
    setError("");
    const timer = setTimeout(() => {
      api<Options>(
        `/api/reporting/options/?${new URLSearchParams({
          kind: dimension,
          q: query,
          start,
          end,
          status,
          page: String(page),
        })}`,
        { signal: controller.signal },
      )
        .then((result) => {
          if (!controller.signal.aborted) setData(result);
        })
        .catch((e) => {
          if (!controller.signal.aborted) setError(e.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 200);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [dimension, query, page, start, end, status]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div
      className="modal-backdrop reports-picker-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="reports-picker-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <h2>{title}</h2>
          {hint && <p className="form-note">{hint}</p>}
        </header>
        <div className="reports-select-actions">
          <button
            type="button"
            className="button secondary"
            onClick={() => setDraft({ all: true, ids: [] })}
          >
            Selecionar todos
          </button>
          <button
            type="button"
            className="button secondary"
            onClick={() => setDraft({ all: false, ids: [] })}
          >
            Desmarcar todos
          </button>
        </div>
        <input
          aria-label={`Buscar ${title.toLowerCase()}`}
          placeholder="Buscar por nome ou código"
          maxLength={120}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(1);
          }}
        />
        <ErrorBox message={error} />
        {loading && <p role="status">Buscando…</p>}
        {data && (
          <>
            <div className="reports-options">
              {data.results.map((item) => (
                <label key={item.id}>
                  <input
                    type="checkbox"
                    checked={isChecked(draft, item.id)}
                    onChange={() => setDraft(toggle(draft, item.id))}
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
            {!data.results.length && (
              <p className="muted">Nenhuma opção no período.</p>
            )}
            <div className="reports-pagination">
              <button
                type="button"
                className="button secondary"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                Anterior
              </button>
              <span>
                {data.count} · pág. {data.page}/{data.pages}
              </span>
              <button
                type="button"
                className="button secondary"
                disabled={page >= data.pages}
                onClick={() => setPage(page + 1)}
              >
                Próxima
              </button>
            </div>
          </>
        )}
        <div className="reports-picker-footer">
          <button type="button" className="button secondary" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="button primary"
            onClick={() => onApply(draft)}
          >
            OK
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
