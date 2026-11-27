import { useEffect, useState } from "react";
import { api, dateKey, send } from "./api";
import { ErrorBox, Field, PasswordInput } from "./components";

export function MailConfiguration({
  onConfigured,
}: {
  onConfigured?: (value: boolean) => void;
}) {
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState("");
  const [configured, setConfigured] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  useEffect(() => {
    api("/api/settings/smtp/")
      .then((v) => {
        setEmail(v.email);
        setConfigured(v.configured);
      })
      .catch((e) => setMessage(e.message));
  }, []);
  async function save(test = false) {
    setBusy(true);
    setMessage("");
    try {
      if (!test || password) {
        const value = await send(
          "/api/settings/smtp/",
          { email, password },
          "PATCH",
        );
        setConfigured(value.configured);
        onConfigured?.(value.configured);
        setPassword("");
      }
      if (test) setMessage((await send("/api/settings/smtp/", {})).detail);
      else
        setMessage(
          "Configuração salva. A fila de ordens de serviço utilizará esta conta.",
        );
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="mail-configuration">
      <h4>Gmail para envio de ordens de serviço</h4>
      <p>
        Ative a verificação em duas etapas e gere uma{" "}
        <a
          href="https://myaccount.google.com/apppasswords"
          target="_blank"
          rel="noreferrer"
        >
          senha de app no Google
        </a>
        .
      </p>
      <Field label="Conta Gmail / Google Workspace">
        <input
          type="email"
          value={email}
          autoComplete="off"
          onChange={(e) => setEmail(e.target.value)}
        />
      </Field>
      <Field label="Senha de app (16 caracteres)">
        <PasswordInput
          autoComplete="new-password"
          value={password}
          placeholder={
            configured
              ? "Senha salva; deixe vazio para manter"
              : "Senha de app do Google"
          }
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      <p className="muted">
        SMTP com conexão TLS. A senha salva não é exibida.{" "}
        <a
          href="https://support.google.com/accounts/answer/185833?hl=pt-BR"
          target="_blank"
          rel="noreferrer"
        >
          Instruções do Google
        </a>
      </p>
      <div className="detail-actions">
        <button
          type="button"
          className="button primary"
          disabled={busy}
          onClick={() => save()}
        >
          Salvar e-mail
        </button>
        <button
          type="button"
          className="button secondary"
          disabled={busy || (!configured && !password)}
          onClick={() => save(true)}
        >
          Testar conexão
        </button>
      </div>
      {message && <p role="status">{message}</p>}
    </section>
  );
}

export function OfflineExport() {
  const now = new Date();
  const [start, setStart] = useState(
      dateKey(new Date(now.getFullYear(), now.getMonth(), 1)),
    ),
    [end, setEnd] = useState(dateKey(now)),
    [internal, setInternal] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function download() {
    setBusy(true);
    setError("");
    try {
      const until = new Date(end + "T12:00:00");
      until.setDate(until.getDate() + 1);
      const response = await fetch(
        `/api/reports/export/?start=${start}&end=${dateKey(until)}&internal=${internal ? 1 : 0}`,
        { credentials: "same-origin" },
      );
      if (!response.ok)
        throw new Error(
          (await response.json()).detail ||
            "Não foi possível exportar o período.",
        );
      const url = URL.createObjectURL(await response.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `atendimentos-${start}-${end}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="offline-export">
      <h3>Arquivo de ordens de serviço para consulta offline</h3>
      <p>
        O ZIP contém o índice, as ordens de serviço e as imagens. Extraia a
        pasta e abra index.html para consultar sem internet.
      </p>
      <div className="form-grid">
        <Field label="De">
          <input
            type="date"
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </Field>
        <Field label="Até (inclusive)">
          <input
            type="date"
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </Field>
      </div>
      <label className="checkbox-line">
        <input
          type="checkbox"
          checked={internal}
          onChange={(e) => setInternal(e.target.checked)}
        />
        Ordens de Serviço internas
      </label>
      <button
        type="button"
        className="button secondary"
        disabled={busy || !start || !end || end < start}
        onClick={download}
      >
        {busy ? "Preparando arquivo…" : "Exportar período (.zip)"}
      </button>
      <ErrorBox message={error} />
    </section>
  );
}

export type BookingDraft = {
  expires_at?: string;
  token: string;
  technician: number;
  starts_at: string;
  ends_at: string;
  name: string;
  technician_name?: string;
  client_name?: string;
};
export function draftToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
