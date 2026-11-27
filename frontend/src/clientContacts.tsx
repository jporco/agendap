import { useState, type FormEvent } from "react";
import { api, send } from "./api";
import { Panel, Field, ErrorBox } from "./components";
import type { Client } from "./types";

const labels = {
  phone: "Telefone",
  email: "E-mail para ordens de serviço",
  contact: "Pessoa de contato",
  address: "Endereço completo",
};
type Contacts = Record<keyof typeof labels, string>;
type ContactResult = Contacts & {
  id: number;
  name: string;
  code: string;
  version: number;
};
export function ClientContactEditor({
  item,
  onClose,
  onSaved,
}: {
  item: Client;
  onClose: () => void;
  onSaved: () => void;
}) {
  const initial = Object.fromEntries(
    Object.keys(labels).map((key) => [
      key,
      item.data[key as keyof typeof item.data] || "",
    ]),
  ) as Contacts;
  const [base, setBase] = useState(initial),
    [draft, setDraft] = useState(initial),
    [version, setVersion] = useState(item.version);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [conflict, setConflict] = useState(false);
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const changes = Object.fromEntries(
      Object.entries(draft).filter(
        ([key, value]) => value.trim() !== base[key as keyof Contacts],
      ),
    );
    if (!Object.keys(changes).length) {
      setBusy(false);
      onClose();
      return;
    }
    try {
      await send(
        `/api/clients/${item.id}/contact/`,
        { version, changes },
        "PATCH",
      );
      onSaved();
    } catch (failure) {
      setError((failure as Error).message);
      setConflict(true);
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    setBusy(true);
    try {
      const current = await api<ContactResult>(
        `/api/clients/${item.id}/contact/`,
      );
      const fresh = Object.fromEntries(
        Object.keys(labels).map((key) => [key, current[key as keyof Contacts]]),
      ) as Contacts;
      setDraft(
        Object.fromEntries(
          Object.entries(draft).map(([key, value]) => [
            key,
            value === base[key as keyof Contacts]
              ? fresh[key as keyof Contacts]
              : value,
          ]),
        ) as Contacts,
      );
      setBase(fresh);
      setVersion(current.version);
      setConflict(false);
      setError(
        "Cadastro atual carregado. Confira seus dados e salve novamente.",
      );
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel
      title="Atualizar dados do cliente"
      subtitle={item.data.name}
      onClose={() => !busy && onClose()}
    >
      <div className="panel-body">
        <ErrorBox message={error} />
        <form onSubmit={save} noValidate>
          <div className="form-grid">
            {Object.entries(labels).map(([key, label]) => (
              <Field
                key={key}
                label={label}
                full={key === "address" || key === "contact"}
              >
                <input
                  type={
                    key === "email" ? "email" : key === "phone" ? "tel" : "text"
                  }
                  maxLength={key === "email" ? 254 : 500}
                  value={draft[key as keyof Contacts]}
                  disabled={busy}
                  onChange={(event) =>
                    setDraft({ ...draft, [key]: event.target.value })
                  }
                />
              </Field>
            ))}
          </div>
          <p className="muted">
            Os ajustes ficam na agenda e são preservados nas atualizações da
            loja.
          </p>
          {conflict && (
            <button
              className="button secondary"
              type="button"
              disabled={busy}
              onClick={refresh}
            >
              Conferir cadastro atual
            </button>
          )}
          <div className="form-actions client-contact-actions">
            <button
              className="button secondary"
              type="button"
              disabled={busy}
              onClick={onClose}
            >
              Cancelar
            </button>
            <button className="button primary" disabled={busy}>
              {busy ? "Salvando…" : "Salvar contatos"}
            </button>
          </div>
        </form>
      </div>
    </Panel>
  );
}
