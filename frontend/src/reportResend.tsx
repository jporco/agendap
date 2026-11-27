import { useEffect, useState } from "react";
import { api, send } from "./api";
import { draftToken } from "./operations";
import type { Appointment } from "./types";
import { ErrorBox, Field } from "./components";

type Kind = "client" | "internal";
type Target = { kind: Kind; recipient: string };
type Options = {
  version: number;
  targets: Target[];
  pending_attachments: number;
  whatsapp: boolean;
};
const label = (target: Target) =>
  `${target.kind === "internal" ? "Ordem de Serviço interna" : "Ordem de Serviço do cliente"} → ${target.recipient}`;

export function ReportResend({
  item,
  allowInternal = false,
  requestKind = null,
  onRequestHandled,
}: {
  item: Appointment;
  allowInternal?: boolean;
  requestKind?: Kind | null;
  onRequestHandled?: () => void;
}) {
  const [kind, setKind] = useState<Kind>("client");
  const [options, setOptions] = useState<Options | null>(null);
  const [channel, setChannel] = useState("");
  const [selected, setSelected] = useState<Target[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!file) return;
    const value = URL.createObjectURL(file);
    setUrl(value);
    return () => URL.revokeObjectURL(value);
  }, [file]);
  const path = `/api/appointments/${item.id}/resend-report/`;
  async function open(targetKind: Kind) {
    if (targetKind === "internal" && !allowInternal) return;
    setKind(targetKind);
    setBusy(true);
    setError("");
    setMessage("");
    setFile(null);
    setChannel("");
    setSelected([]);
    setConfirm(false);
    try {
      const data = await api<Options>(path);
      const recipients = data.targets.filter((row) => row.kind === targetKind);
      setOptions(data);
      setKey(draftToken());
      setSelected(recipients);
      setChannel(
        recipients.length
          ? targetKind
          : targetKind === "client" && data.whatsapp
            ? "whatsapp"
            : "",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!requestKind) return;
    void open(requestKind);
    onRequestHandled?.();
  }, [requestKind]);
  const ready =
    !!options &&
    (kind === "client" || allowInternal) &&
    !options.pending_attachments &&
    (channel === "whatsapp"
      ? kind === "client" && options.whatsapp
      : channel === kind &&
        !!selected.length &&
        selected.every((row) => row.kind === kind));
  const documentLabel = kind === "client" ? "O.S. do cliente" : "O.S. interna";
  async function submit() {
    if (busy || !ready) return;
    setBusy(true);
    setError("");
    const payload = {
      request_id: key,
      version: options!.version,
      channel: channel === "whatsapp" ? "whatsapp" : "email",
      targets: selected,
      confirm: true,
    };
    try {
      if (channel === "whatsapp") {
        const csrf =
          document.cookie
            .split("; ")
            .find((v) => v.startsWith("csrftoken="))
            ?.split("=")[1] || "";
        const response = await fetch(path, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRFToken": csrf },
          body: JSON.stringify(payload),
        });
        if (!response.ok) {
          const data = await response.json();
          throw new Error(
            typeof data.detail === "string"
              ? data.detail
              : JSON.stringify(data),
          );
        }
        setFile(
          new File(
            [await response.blob()],
            `os-cliente-${item.identifier || String(item.id).padStart(5, "0")}.pdf`,
            { type: "application/pdf" },
          ),
        );
        setMessage(
          "PDF do cliente preparado. O envio deve ser confirmado no WhatsApp; o sistema não envia automaticamente.",
        );
      } else {
        const result = await send<{
          deliveries: (Target & { status: string })[];
          smtp_configured: boolean;
        }>(path, payload);
        setMessage(
          result.deliveries
            .map(
              (row) =>
                `${label(row)} · ${row.status === "sent" ? "Reenvio já realizado" : row.status === "failed" ? "Falha no reenvio" : "Reenvio solicitado"}`,
            )
            .join("\n") +
            (result.smtp_configured
              ? ""
              : "\nAguardando configuração de e-mail em Configurações → E-mails."),
        );
      }
      setOptions(null);
      setConfirm(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!options && !error && !message && !file) return null;
  return (
    <section aria-label="Reenvio da ordem de serviço do atendimento">
      <ErrorBox message={error} />
      {options && (
        <>
          <h4>Reenviar {documentLabel}</h4>
          <p className="form-note">
            Reenvio manual, sem alterar os envios automáticos. Confira os
            destinatários atuais antes de confirmar.
          </p>
          {!!options.pending_attachments && (
            <p role="status" className="form-note">
              Aguarde {options.pending_attachments} foto(s) pendente(s) antes de
              reenviar a ordem de serviço.
            </p>
          )}
          {!confirm ? (
            <>
              {kind === "client" ? (
                <Field label="Forma de reenvio">
                  <select
                    value={channel}
                    onChange={(e) => {
                      setChannel(e.target.value);
                      setSelected(
                        options.targets.filter(
                          (row) =>
                            row.kind === kind && row.kind === e.target.value,
                        ),
                      );
                    }}
                  >
                    <option value="">Selecione</option>
                    {options.targets.some((row) => row.kind === "client") && (
                      <option value="client">E-mail do cliente</option>
                    )}
                    {options.whatsapp && (
                      <option value="whatsapp">
                        Ordem de Serviço do cliente por WhatsApp
                      </option>
                    )}
                  </select>
                </Field>
              ) : (
                <p className="form-note">
                  Envio da O.S. interna por e-mail para os destinatários
                  configurados.
                </p>
              )}
              {!options.targets.some((row) => row.kind === kind) && (
                <p className="form-note">
                  {kind === "internal"
                    ? "Nenhum destinatário interno configurado. Confira Configurações → E-mails."
                    : "Cliente sem e-mail cadastrado. Confira o cadastro ou use WhatsApp."}
                </p>
              )}
              {options.targets
                .filter((row) => row.kind === kind && row.kind === channel)
                .map((row) => (
                  <label
                    className="checkbox-line"
                    key={row.kind + row.recipient}
                  >
                    <input
                      type="checkbox"
                      checked={selected.includes(row)}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked
                            ? [...selected, row]
                            : selected.filter((value) => value !== row),
                        )
                      }
                    />
                    {row.recipient}
                  </label>
                ))}
              {channel === "whatsapp" && (
                <p className="form-note">
                  Será preparado somente o PDF do cliente, sem observações
                  internas ou localização. Escolha a conversa e confirme o envio
                  no WhatsApp.
                </p>
              )}
              <div className="form-actions">
                <button
                  className="button secondary"
                  onClick={() => setOptions(null)}
                >
                  Cancelar
                </button>
                <button
                  className="button primary"
                  disabled={!ready}
                  onClick={() => setConfirm(true)}
                >
                  Continuar
                </button>
              </div>
            </>
          ) : (
            <>
              <p>
                Deseja realmente reenviar a {documentLabel} deste atendimento?
              </p>
              {selected.map((row) => (
                <p className="form-note" key={row.kind + row.recipient}>
                  {label(row)}
                </p>
              ))}
              {channel === "whatsapp" && (
                <p className="form-note">
                  Ordem de Serviço do cliente por WhatsApp. A confirmação final
                  será feita no aplicativo de mensagens.
                </p>
              )}
              <div className="form-actions">
                <button
                  className="button secondary"
                  disabled={busy}
                  onClick={() => setConfirm(false)}
                >
                  Voltar
                </button>
                <button
                  className="button primary"
                  disabled={busy}
                  onClick={submit}
                >
                  {busy ? "Aguarde…" : "Confirmar reenvio"}
                </button>
              </div>
            </>
          )}
        </>
      )}
      {message && (
        <p
          role="status"
          className="form-note"
          style={{ whiteSpace: "pre-line" }}
        >
          {message}
        </p>
      )}
      {file && url && (
        <>
          {navigator.canShare?.({ files: [file] }) && (
            <button
              className="button secondary"
              onClick={async () => {
                try {
                  await navigator.share({
                    files: [file],
                    title: "Ordem de Serviço do atendimento",
                  });
                } catch (e) {
                  if ((e as Error).name !== "AbortError")
                    setError(
                      "Não foi possível compartilhar. Baixe o PDF e anexe no WhatsApp.",
                    );
                }
              }}
            >
              Compartilhar PDF — selecione WhatsApp
            </button>
          )}
          <a className="button secondary" href={url} download={file.name}>
            Baixar PDF para anexar no WhatsApp
          </a>
          <a
            className="button secondary"
            href="https://web.whatsapp.com/"
            target="_blank"
            rel="noopener noreferrer"
          >
            Abrir WhatsApp Web
          </a>
          <p className="form-note">
            No computador, baixe o PDF e anexe na conversa desejada. Não é
            enviado um link privado da agenda.
          </p>
        </>
      )}
    </section>
  );
}
