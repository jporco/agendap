import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MapPinCheck } from "lucide-react";
import type { Client } from "./types";
import { api, send } from "./api";
import { ErrorBox, Panel } from "./components";

type Store = {
  external_id: string;
  code: string;
  name: string;
  address: string;
};
type Row = {
  key: string;
  label: string;
  agenda: string;
  store: string;
  same: boolean;
};
export type ClientPreview = {
  store: Store | null;
  agenda_id: number | null;
  version: number | null;
  fields: Row[];
  candidates: { store: Store; fields: Row[] }[];
};

export function StoreComparison({
  preview,
  addressOnly = false,
  onClose,
  onUpdated,
}: {
  preview: ClientPreview;
  addressOnly?: boolean;
  onClose: () => void;
  onUpdated: (client: Client) => void;
}) {
  const [candidate, setCandidate] = useState<number | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const chosen = candidate !== null ? preview.candidates[candidate] : null;
  const store = chosen?.store || preview.store;
  const fields = (chosen?.fields || preview.fields).filter(
    (row) => !addressOnly || row.key === "address",
  );
  return (
    <section className="store-comparison" aria-label="Comparação com a API">
      <h3>
        {addressOnly ? "Conferir endereço" : "Conferir cadastro com a loja"}
      </h3>
      <p className="muted">
        Marque somente os campos que deseja atualizar. Os demais dados da agenda
        serão mantidos.
      </p>
      <ErrorBox message={error} />
      {!store && !preview.candidates.length && (
        <p>
          Nenhum cliente encontrado na API. O cadastro da agenda será mantido.
        </p>
      )}
      {!preview.store && preview.candidates.length > 0 && (
        <div className="comparison-candidates">
          <p>Selecione o cadastro correto da loja para comparar:</p>
          {preview.candidates.map((item, i) => (
            <button
              key={item.store.external_id}
              type="button"
              className={`button secondary ${candidate === i ? "selected" : ""}`}
              disabled={busy}
              onClick={() => {
                setCandidate(i);
                setSelected([]);
              }}
            >
              {item.store.name} · cód. {item.store.code} ·{" "}
              {item.store.address || "Sem endereço"}
            </button>
          ))}
        </div>
      )}
      {fields.map((row) => (
        <label
          className={`comparison-row ${row.same ? "same" : "diff"}`}
          key={row.key}
        >
          <input
            type="checkbox"
            aria-label={`Atualizar ${row.label}`}
            disabled={busy || row.same}
            checked={selected.includes(row.key)}
            onChange={(event) =>
              setSelected((current) =>
                event.target.checked
                  ? [...current, row.key]
                  : current.filter((key) => key !== row.key),
              )
            }
          />
          <span>
            <strong>
              {row.label} · {row.same ? "Igual" : "Diferente"}
            </strong>
            <small>Agenda: {row.agenda || "Não informado"}</small>
            <small>API da loja: {row.store || "Não informado"}</small>
          </span>
        </label>
      ))}
      <div className="comparison-actions">
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={onClose}
        >
          Manter na agenda
        </button>
        {store && (
          <button
            type="button"
            className="button primary"
            disabled={busy || (!selected.length && !!preview.store)}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                const result = await send<Client>("/api/store-clients/apply/", {
                  external_id: store.external_id,
                  client_id: preview.agenda_id,
                  version: preview.version,
                  fields: selected.length
                    ? selected
                    : fields.filter((row) => row.same).map((row) => row.key),
                });
                onUpdated(result);
              } catch (failure) {
                setError((failure as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Atualizando…" : "Atualizar selecionados"}
          </button>
        )}
      </div>
    </section>
  );
}

export function AddressCheck({
  client,
  disabled,
  onUpdated,
}: {
  client: Client;
  disabled?: boolean;
  onUpdated: (client: Client) => void;
}) {
  const [preview, setPreview] = useState<ClientPreview | null>(null);
  const [status, setStatus] = useState<"equal" | "different" | "warning">(
    "warning",
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const generation = useRef(0);
  const checkedAt = useRef(0);
  useEffect(() => setOpen(false), [client.id]);
  useEffect(() => {
    const request = ++generation.current;
    const controller = new AbortController();
    setPreview(null);
    setStatus("warning");
    setBusy(true);
    setError("");
    if (client.api_check_enabled === false) {
      setBusy(false);
      return () => {
        generation.current++;
        controller.abort();
      };
    }
    const timer = window.setTimeout(async () => {
      try {
        const result = await api<ClientPreview>("/api/store-clients/preview/", {
          method: "POST",
          body: JSON.stringify({ client_id: client.id }),
          signal: controller.signal,
        });
        if (request !== generation.current) return;
        if (
          result.agenda_id !== client.id ||
          result.version !== client.version
        ) {
          setError(
            "O cadastro foi alterado no servidor. Selecione o cliente novamente antes de atualizar o endereço.",
          );
          return;
        }
        const address = result.fields.find((row) => row.key === "address");
        setStatus(
          result.store && address?.store.trim()
            ? address.same && address.agenda.trim()
              ? "equal"
              : "different"
            : "warning",
        );
        setPreview(result);
        checkedAt.current = Date.now();
      } catch (failure) {
        if (!controller.signal.aborted && request === generation.current)
          setError((failure as Error).message);
      } finally {
        if (request === generation.current) setBusy(false);
      }
    }, 250);
    return () => {
      generation.current++;
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    client.id,
    client.version,
    client.data.address,
    client.api_check_enabled,
    retry,
  ]);
  const address = preview?.fields.find((row) => row.key === "address");
  const label =
    status === "equal"
      ? "Endereço igual ao da API"
      : status === "different"
        ? "Endereço diferente do da API"
        : busy
          ? "Conferindo endereço na API"
          : "Endereço não identificado na API";
  return (
    <div className="address-check">
      <button
        type="button"
        className={`icon-button address-check--${client.api_check_enabled === false ? "disabled" : status}`}
        aria-label="Conferir endereço na API"
        title={
          client.api_check_enabled === false
            ? "Verificação da API desativada"
            : label
        }
        data-status={status}
        disabled={disabled || client.api_check_enabled === false}
        onClick={() => {
          setOpen(true);
          if (checkedAt.current && Date.now() - checkedAt.current > 60000)
            setRetry((value) => value + 1);
        }}
      >
        <MapPinCheck size={18} />
      </button>
      {open &&
        createPortal(
          <Panel
            title="Conferir endereço"
            subtitle={client.data.name}
            onClose={() => setOpen(false)}
          >
            <div className="panel-body">
              <p role="status">{label}</p>
              <ErrorBox message={error} />
              <div className="address-check-comparison">
                <section>
                  <h3>Agenda</h3>
                  <p>
                    {address?.agenda || client.data.address || "Não informado"}
                  </p>
                </section>
                <section>
                  <h3>API da loja</h3>
                  <p>
                    {address?.store ||
                      (busy ? "Consultando…" : "Não identificado")}
                  </p>
                </section>
              </div>
              {!busy && !preview?.store && (
                <p className="muted">
                  Nenhuma correspondência única foi identificada. O cadastro
                  atual será mantido.
                </p>
              )}
              <div className="detail-actions">
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => setOpen(false)}
                >
                  Fechar e manter atual
                </button>
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={() => setRetry((value) => value + 1)}
                >
                  Conferir novamente
                </button>
                <button
                  type="button"
                  className="button primary"
                  disabled={
                    busy ||
                    !preview?.store ||
                    !address?.store.trim() ||
                    status === "equal"
                  }
                  onClick={async () => {
                    if (!preview?.store) return;
                    const request = generation.current;
                    setBusy(true);
                    setError("");
                    try {
                      const result = await send<Client>(
                        "/api/store-clients/apply/",
                        {
                          external_id: preview.store.external_id,
                          client_id: preview.agenda_id,
                          version: preview.version,
                          fields: ["address"],
                        },
                      );
                      if (request !== generation.current) return;
                      setOpen(false);
                      onUpdated(result);
                    } catch (failure) {
                      if (request === generation.current)
                        setError((failure as Error).message);
                    } finally {
                      if (request === generation.current) setBusy(false);
                    }
                  }}
                >
                  Puxar endereço da API
                </button>
              </div>
            </div>
          </Panel>,
          document.body,
        )}
    </div>
  );
}
