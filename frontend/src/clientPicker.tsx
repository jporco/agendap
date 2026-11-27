import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { send } from "./api";
import type { Client } from "./types";
import { ErrorBox, Panel } from "./components";
import { BusinessHoursBadge } from "./businessHours";
import { LocalClientCreate } from "./localClientCreate";

type StoreRow = {
  external_id: string;
  code: string;
  name: string;
  address: string;
  city: string;
  state: string;
  document_hint: string;
  imported_id: number | null;
};
type Card = {
  external_id: string;
  code: string;
  name: string;
  document: string;
  address: string;
  phone: string;
};
type FieldRow = {
  key: string;
  label: string;
  agenda: string;
  store: string;
  same: boolean;
};
type Similar = {
  id: number;
  version: number;
  name: string;
  address: string;
  document: string;
  code: string;
};
const API_OFF = "API indisponível no momento. Tente novamente mais tarde.";

type Preview = {
  store: Card | null;
  agenda_id: number | null;
  version: number | null;
  fields: FieldRow[];
  candidates: { store: Card; fields: FieldRow[] }[];
  similar: Similar[];
};

export function ClientPicker({
  client,
  disabled,
  storeApiActive = true,
  onSelect,
}: {
  client: Client | null;
  disabled?: boolean;
  storeApiActive?: boolean;
  onSelect: (client: Client) => void;
}) {
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(false);
  const [localRows, setLocalRows] = useState<Client[] | null>(null);
  const [storeRows, setStoreRows] = useState<StoreRow[] | null>(null);
  const [review, setReview] = useState<Preview | null>(null);
  const [storeOpen, setStoreOpen] = useState(false);
  const [createLocal, setCreateLocal] = useState(false);
  const generation = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [apiNote, setApiNote] = useState("");

  function fail(failure: unknown) {
    const message = failure instanceof Error ? failure.message : API_OFF;
    if (message.includes("comunicação")) {
      setApiNote(API_OFF);
      setError("");
      return;
    }
    setApiNote("");
    setError(message);
  }

  useEffect(() => {
    if (!editing) setText(client?.data.name || "");
  }, [client, editing]);
  useEffect(() => {
    if (!editing || text.trim().length < 1) {
      setLocalRows(null);
      return;
    }
    let cancel = false;
    const timer = setTimeout(async () => {
      try {
        const result = await send<{ results: Client[] }>(
          "/api/clients/search/",
          { q: text.trim(), page: 1 },
        );
        if (!cancel) setLocalRows(result.results);
      } catch (failure) {
        if (!cancel) fail(failure);
      }
    }, 200);
    return () => {
      cancel = true;
      clearTimeout(timer);
    };
  }, [editing, text]);

  async function chooseLocal(row: Client) {
    onSelect(row);
    setText(row.data.name);
    setEditing(false);
    setStoreRows(null);
    setError("");
    setApiNote("");
    setReview(null);
  }

  async function openStore(externalId: string) {
    const request = ++generation.current;
    setBusy(true);
    setError("");
    try {
      const value = await send<Preview>("/api/store-clients/preview/", {
        external_id: externalId,
      });
      if (request === generation.current) setReview(value);
    } catch (failure) {
      if (request === generation.current) fail(failure);
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }

  async function apply(
    externalId: string,
    clientId?: number | null,
    version?: number | null,
  ) {
    const request = ++generation.current;
    setBusy(true);
    setError("");
    try {
      const saved = await send<Client>("/api/store-clients/apply/", {
        external_id: externalId,
        client_id: clientId || null,
        version: version ?? null,
      });
      if (request !== generation.current) return;
      onSelect(saved);
      setText(saved.data.name);
      setReview(null);
      setEditing(false);
      setStoreRows(null);
      setStoreOpen(false);
    } catch (failure) {
      if (request === generation.current) fail(failure);
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }
  function closeStore() {
    generation.current++;
    setStoreOpen(false);
    setReview(null);
    setBusy(false);
    setEditing(false);
  }
  async function searchStore() {
    const request = ++generation.current;
    setStoreOpen(true);
    setEditing(false);
    setReview(null);
    setStoreRows(null);
    setBusy(true);
    setError("");
    setApiNote("");
    try {
      const result = await send<{ results: StoreRow[] }>(
        "/api/store-clients/search/",
        { q: text.trim(), page: 1 },
      );
      if (request === generation.current) setStoreRows(result.results);
    } catch (failure) {
      if (request === generation.current) fail(failure);
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }

  return (
    <div className="client-picker">
      <div className="client-name-line">
        {client && (
          <BusinessHoursBadge
            enabled={client.business_hours_enabled}
            hours={client.business_hours}
            onCallDays={client.business_on_call_days}
            note={client.business_hours_note}
          />
        )}
        <span className="search-input">
          <Search size={16} />
          <input
            value={text}
            disabled={disabled}
            placeholder="Digite o nome, CPF ou CNPJ"
            autoComplete="off"
            aria-label="Cliente"
            onFocus={(event) => {
              setEditing(true);
              setStoreRows(null);
              event.currentTarget.select();
            }}
            onChange={(event) => {
              setText(event.target.value);
              setEditing(true);
              setStoreRows(null);
              setReview(null);
              setError("");
              setApiNote("");
            }}
            onBlur={() => setTimeout(() => setEditing(false), 200)}
          />
        </span>
      </div>
      {!storeOpen && <ErrorBox message={error} />}
      {!storeOpen && apiNote && <small className="muted">{apiNote}</small>}
      {editing && text.trim().length >= 1 && (
        <div
          className="client-picker-list"
          onMouseDown={(event) => event.preventDefault()}
        >
          {(localRows || []).map((row) => (
            <button type="button" key={row.id} onClick={() => chooseLocal(row)}>
              <strong>{row.data.name}</strong>
              <small>
                {row.code ? `Cód. ${row.code} · ` : ""}
                {row.data.document || "Sem documento"} ·{" "}
                {row.data.address || "Sem endereço"}
              </small>
            </button>
          ))}
          {localRows && !localRows.length && (
            <small className="muted">
              Nenhum cliente na agenda com esse texto.
            </small>
          )}
          {text.trim().length >= 2 &&
            (storeApiActive ? (
              <button
                type="button"
                className="client-picker-store"
                disabled={busy}
                onClick={() => void searchStore()}
              >
                Buscar na API
              </button>
            ) : (
              <button
                type="button"
                className="client-picker-store"
                disabled={busy}
                onClick={() => {
                  setEditing(false);
                  setCreateLocal(true);
                }}
              >
                Adicionar cliente
              </button>
            ))}
        </div>
      )}
      {createLocal && !storeApiActive && (
        <LocalClientCreate
          onClose={() => setCreateLocal(false)}
          onCreated={(created) => {
            setCreateLocal(false);
            void chooseLocal(created);
          }}
        />
      )}
      {storeOpen && storeApiActive && (
        <Panel
          title="Buscar cliente na API"
          subtitle={`Consulta: ${text}`}
          onClose={closeStore}
          wide
        >
          <div className="panel-body store-client-body" aria-busy={busy}>
            <ErrorBox message={error || apiNote} />
            {busy && <p role="status">Consultando cadastro…</p>}
            {!review && (
              <div className="store-client-results">
                {(storeRows || []).map((row) => (
                  <button
                    type="button"
                    key={row.external_id}
                    disabled={busy}
                    onClick={() => void openStore(row.external_id)}
                  >
                    <strong>{row.name}</strong>
                    <span>{row.address || "Endereço não informado"}</span>
                    <small>
                      Cód. {row.code} · {row.city}
                      {row.state ? `/${row.state}` : ""} ·{" "}
                      {row.document_hint || "Sem documento"}
                    </small>
                  </button>
                ))}
                {storeRows?.length === 0 && (
                  <p>Nenhum cliente encontrado na API.</p>
                )}
              </div>
            )}
            {review && (
              <div className="client-review">
                <h3>Conferir cadastro</h3>
                <p>
                  Nada é gravado até você escolher. Pode manter o cadastro da
                  agenda.
                </p>
                {review.fields.map((field) => (
                  <div
                    key={field.key}
                    className={`client-compare-field ${field.same ? "same" : "diff"}`}
                  >
                    <span>{field.label}</span>
                    <small>Agenda: {field.agenda || "—"}</small>
                    <small>Loja: {field.store || "—"}</small>
                  </div>
                ))}
                {review.candidates.map((item) => (
                  <div key={item.store.external_id}>
                    <span>
                      {item.store.name} · {item.store.address || "sem endereço"}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        apply(
                          item.store.external_id,
                          review.agenda_id,
                          review.version,
                        )
                      }
                    >
                      Atualizar com este
                    </button>
                  </div>
                ))}
                {review.similar.map((item) => (
                  <div key={item.id}>
                    <span>
                      {item.name} · {item.address || "sem endereço"}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        apply(review.store!.external_id, item.id, item.version)
                      }
                    >
                      Atualizar este
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <footer className="store-client-actions">
            {review && (
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() => setReview(null)}
              >
                Voltar aos resultados
              </button>
            )}
            <button
              type="button"
              className="button secondary compact"
              onClick={closeStore}
            >
              {client ? "Manter na agenda" : "Voltar ao atendimento"}
            </button>
            {review?.store && (
              <button
                type="button"
                className="button primary compact"
                disabled={busy}
                onClick={() =>
                  apply(
                    review.store!.external_id,
                    review.agenda_id,
                    review.version,
                  )
                }
              >
                {review.agenda_id
                  ? "Atualizar com a loja"
                  : "Trazer para a agenda"}
              </button>
            )}
          </footer>
        </Panel>
      )}
    </div>
  );
}
