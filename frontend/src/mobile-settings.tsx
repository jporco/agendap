import { useState } from "react";
import { Copy } from "lucide-react";
import { PasswordInput } from "./components";
import type { Company } from "./types";

async function writeClipboard(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.left = "-9999px";
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand("copy");
  area.remove();
  if (!ok) throw new Error("copy");
}

export function MobileSettings({
  company: c,
  onChange,
}: {
  company: Company;
  onChange: (value: Company) => void;
}) {
  const [copied, setCopied] = useState<"url" | "key" | "code" | "">("");
  const [copyError, setCopyError] = useState("");
  const set = (key: keyof Company, value: unknown) =>
    onChange({ ...c, [key]: value });
  const keyValue = (c.mobile_api_key || "").trim();
  const serverUrl = (c.mobile_server_url || "").trim();
  function connectionCode() {
    const bytes = new TextEncoder().encode(JSON.stringify({ server: serverUrl, key: keyValue }));
    return "AGENDA1:" + btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
  }
  const keyMissing = c.mobile_key_configured && !keyValue;

  async function copyText(kind: "url" | "key" | "code", value: string, emptyMsg: string) {
    setCopyError("");
    if (!value) {
      setCopyError(emptyMsg);
      return;
    }
    try {
      await writeClipboard(value);
      setCopied(kind);
      window.setTimeout(() => setCopied(""), 2000);
    } catch {
      setCopied("");
      setCopyError("Não foi possível copiar.");
    }
  }

  function downloadApk() {
    const link = document.createElement("a");
    link.href = "/api/mobile/app-download/";
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  function generateKey() {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const next = Array.from(bytes, (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    setCopyError("");
    setCopied("");
    set("mobile_api_key", next);
  }

  return (
    <section className="apk-settings">
      <h3>Aplicativo Android e encerramento</h3>
      <div className="detail-actions apk-settings-actions">
        <button type="button" className="button secondary" onClick={downloadApk}>
          Baixar aplicativo
        </button>
      </div>
      <label className="checkbox-line">
        <input
          type="checkbox"
          checked={c.mobile_enabled}
          onChange={(e) => set("mobile_enabled", e.target.checked)}
        />
        Habilitar acesso dos técnicos pelo APK
      </label>
      <label className="checkbox-line">
        <input
          type="checkbox"
          checked={c.block_future_day_starts !== false}
          onChange={(e) => set("block_future_day_starts", e.target.checked)}
        />
        Não permitir realizar atendimentos de dias seguintes
      </label>
      <p className="muted">
        Ligado (padrão): o técnico só inicia atendimentos de hoje ou de dias
        anteriores. Amanhã em diante fica bloqueado. Desligado: permite iniciar
        o dia seguinte, com aviso na tela.
      </p>

      <div className="apk-access">
        <h4>Acesso do APK</h4>
        <p className="muted">
          No celular, abra a engrenagem e importe o código de conexão. O código contém a chave de acesso.
        </p>
        <label className="field">
          Endereço do servidor
          <span className="secret-field">
            <input
              readOnly
              value={serverUrl}
              placeholder="Indisponível"
              aria-label="Endereço do servidor"
            />
            <button
              type="button"
              className="icon-button"
              aria-label="Copiar endereço"
              title={serverUrl ? "Copiar endereço" : "Nenhum endereço"}
              disabled={!serverUrl}
              onClick={() =>
                void copyText("url", serverUrl, "Nenhum endereço para copiar.")
              }
            >
              <Copy size={16} />
            </button>
          </span>
          {copied === "url" && <span className="muted">Copiado</span>}
        </label>
        <label className="field">
          Chave do aplicativo (mínimo 32 caracteres)
          <span className="secret-field">
            <PasswordInput
              autoComplete="new-password"
              value={keyValue}
              placeholder={
                c.mobile_key_configured
                  ? "Chave configurada. Preencha somente para substituir."
                  : "Defina uma chave antes de habilitar o aplicativo"
              }
              onChange={(e) => {
                setCopyError("");
                set("mobile_api_key", e.target.value || undefined);
              }}
            />
            <button
              type="button"
              className="icon-button"
              aria-label="Copiar chave"
              title={keyValue ? "Copiar chave" : "Nenhuma chave para copiar"}
              disabled={!keyValue}
              onClick={() =>
                void copyText("key", keyValue, "Nenhuma chave para copiar.")
              }
            >
              <Copy size={16} />
            </button>
          </span>
          {copied === "key" && <span className="muted">Copiada</span>}
          {copyError && <span className="muted">{copyError}</span>}
          {keyMissing && (
            <span className="muted">
              A chave em uso não está gravada de forma recuperável no servidor
              (só o verificador). Gere uma nova e salve para ela aparecer e
              poder ser copiada — isso encerra as sessões atuais do app. Se
              ainda tiver a chave antiga, cole aqui e salve: a exibição volta
              sem trocar a chave.
            </span>
          )}
        </label>
        <div className="apk-access-actions">
          <button type="button" className="button secondary"
            disabled={!serverUrl || keyValue.length < 32 || keyValue.length > 1024}
            onClick={() => void copyText("code", connectionCode(), "Conexão indisponível.")}>
            <Copy size={16} /> {copied === "code" ? "Código copiado" : "Copiar código de conexão"}
          </button>
          <button
            type="button"
            className="button secondary"
            onClick={generateKey}
          >
            Gerar nova chave
          </button>
        </div>
        <p className="muted">
          Trocar a chave revoga as sessões anteriores. Use HTTPS fora da rede
          privada/VPN.
        </p>
      </div>

      <div className="form-grid">
        <label className="field">
          Consulta de novos atendimentos (segundos)
          <input
            type="number"
            min={15}
            max={300}
            value={c.mobile_poll_seconds}
            onChange={(e) => set("mobile_poll_seconds", Number(e.target.value))}
          />
        </label>
        <label className="field">
          Intervalo do GPS durante atendimento (segundos)
          <input
            type="number"
            min={30}
            max={1800}
            value={c.gps_interval_seconds}
            onChange={(e) =>
              set("gps_interval_seconds", Number(e.target.value))
            }
          />
        </label>
        <label className="checkbox-line">
          <input
            type="checkbox"
            checked={c.minimum_photos > 0}
            onChange={(e) => set("minimum_photos", e.target.checked ? 1 : 0)}
          />
          Exigir fotos para concluir o atendimento
        </label>
        {c.minimum_photos > 0 && (
          <label className="field">
            Quantidade mínima de fotos
            <input
              type="number"
              min={1}
              max={20}
              value={c.minimum_photos}
              onChange={(e) => set("minimum_photos", Number(e.target.value))}
            />
          </label>
        )}
      </div>
      <label className="checkbox-line">
        <input
          type="checkbox"
          checked={c.require_signature}
          onChange={(e) => set("require_signature", e.target.checked)}
        />
        Exigir assinatura do recebedor
      </label>
      <label className="checkbox-line">
        <input
          type="checkbox"
          checked={c.require_recipient_document}
          onChange={(e) => set("require_recipient_document", e.target.checked)}
        />
        Exigir documento do recebedor (CPF/RG/CNPJ)
      </label>
      <p className="muted">
        Desativado: o documento é opcional. Se preenchido, deve ser válido. Nome
        do recebedor e exigência de assinatura permanecem independentes.
      </p>
      <label className="checkbox-line">
        <input
          type="checkbox"
          checked={c.mobile_require_location}
          onChange={(e) => set("mobile_require_location", e.target.checked)}
        />
        Exigir localização nas ações de veículo, troca de serviço e desfazer
        início
      </label>
      <p className="form-note">
        Deslocamento, início, pausa e conclusão podem sincronizar sem GPS.
        Quando disponível e válido, o ponto é registrado junto à etapa.
      </p>
      <label className="checkbox-line">
        <input
          type="checkbox"
          checked={c.mobile_allow_vehicle_selection}
          onChange={(e) =>
            set("mobile_allow_vehicle_selection", e.target.checked)
          }
        />
        Permitir seleção e solicitação de veículos no aplicativo
      </label>
      <p className="muted">
        Ativado por padrão. A permissão individual é definida em Usuários e
        permissões → Selecionar veículos e solicitar entrega de carro.
      </p>
      <h3>Checklist de conclusão</h3>
      <p className="muted">
        Todos os itens precisam de resposta. Itens obrigatórios exigem Sim. A
        regra vigente é conferida ao concluir e preservada na ordem de serviço.
      </p>
      {(c.completion_checklist || []).map((item, i) => (
        <div className="form-grid" key={item.id}>
          <label className="field">
            Verificação {i + 1}
            <input
              required
              maxLength={200}
              value={item.label}
              onChange={(e) =>
                set(
                  "completion_checklist",
                  c.completion_checklist.map((v, n) =>
                    n === i ? { ...v, label: e.target.value } : v,
                  ),
                )
              }
            />
          </label>
          <label className="checkbox-line">
            <input
              type="checkbox"
              checked={item.required}
              onChange={(e) =>
                set(
                  "completion_checklist",
                  c.completion_checklist.map((v, n) =>
                    n === i ? { ...v, required: e.target.checked } : v,
                  ),
                )
              }
            />
            Obrigatório
          </label>
          <button
            type="button"
            className="text-button"
            onClick={() =>
              set(
                "completion_checklist",
                c.completion_checklist.filter((_, n) => n !== i),
              )
            }
          >
            Remover item
          </button>
        </div>
      ))}
      <button
        type="button"
        className="button secondary"
        onClick={() =>
          set("completion_checklist", [
            ...(c.completion_checklist || []),
            { id: "item_" + Date.now(), label: "", required: true },
          ])
        }
      >
        Adicionar verificação
      </button>
      <p className="muted">
        Quando a exigência de fotos estiver desativada, fotos e anexos continuam
        opcionais. Destinatários e envio automático ficam na aba E-mails.
      </p>
    </section>
  );
}
