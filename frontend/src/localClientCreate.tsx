import { useState, type FormEvent } from "react";
import type { Client } from "./types";
import { send } from "./api";
import { Panel, Field, Submit, ErrorBox, PasswordInput } from "./components";

export function LocalClientCreate({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (client: Client) => void;
}) {
  const [name, setName] = useState("");
  const [document, setDocument] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [contact, setContact] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Informe o nome do cliente.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const local_data: Record<string, string> = { name: trimmed };
      if (document.trim()) local_data.document = document.trim();
      if (phone.trim()) local_data.phone = phone.trim();
      if (email.trim()) local_data.email = email.trim();
      if (address.trim()) local_data.address = address.trim();
      if (contact.trim()) local_data.contact = contact.trim();
      const created = await send<Client>("/api/clients/", {
        local_data,
        api_check_enabled: false,
      });
      onCreated(created);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      title="Adicionar cliente"
      subtitle="Cadastro local na agenda. Sem consulta à loja."
      onClose={onClose}
    >
      <form className="stack-form" onSubmit={save}>
        <ErrorBox message={error} />
        <Field label="Nome da empresa / unidade">
          <input
            required
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="CPF / CNPJ">
          <input value={document} onChange={(e) => setDocument(e.target.value)} />
        </Field>
        <Field label="Telefone">
          <input value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field label="E-mail">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="Endereço">
          <input value={address} onChange={(e) => setAddress(e.target.value)} />
        </Field>
        <Field label="Pessoa de contato">
          <input value={contact} onChange={(e) => setContact(e.target.value)} />
        </Field>
        <div className="form-footer">
          <button type="button" className="button secondary" onClick={onClose}>
            Cancelar
          </button>
          <Submit busy={busy}>Criar cliente</Submit>
        </div>
      </form>
    </Panel>
  );
}

export function AdminPasswordConfirm({
  title,
  subtitle,
  confirmLabel,
  onClose,
  onConfirm,
}: {
  title: string;
  subtitle: string;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: (password: string) => Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onConfirm(password);
    } catch (failure) {
      setError((failure as Error).message);
      setBusy(false);
      return;
    }
    setBusy(false);
  }

  return (
    <Panel title={title} subtitle={subtitle} onClose={onClose}>
      <form className="stack-form" onSubmit={submit}>
        <ErrorBox message={error} />
        <Field label="Senha de administrador">
          <PasswordInput
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoFocus
          />
        </Field>
        <div className="form-footer">
          <button type="button" className="button secondary" onClick={onClose}>
            Cancelar
          </button>
          <Submit busy={busy}>{confirmLabel}</Submit>
        </div>
      </form>
    </Panel>
  );
}
