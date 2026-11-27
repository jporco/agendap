import { searchText as fold } from "./searchText";
import { useEffect, useState } from "react";
import { Search, Smartphone } from "lucide-react";
import { api } from "./api";
import { Panel } from "./components";
import { teamMatches } from "./teamMatch";

export { fold, teamMatches };

export function TeamSearch({
  open,
  query,
  onQuery,
  onToggle,
  onApk,
}: {
  open: boolean;
  query: string;
  onQuery: (value: string) => void;
  onToggle: () => void;
  onApk: () => void;
}) {
  return (
    <span className="team-tools">
      {open && (
        <input
          className="team-search"
          aria-label="Pesquisar técnico"
          value={query}
          autoFocus
          onChange={(event) => onQuery(event.target.value)}
        />
      )}
      <button type="button" className="icon-button" aria-label="Pesquisar" onClick={onToggle}>
        <Search size={16} />
      </button>
      <button
        type="button"
        className="icon-button"
        aria-label="Baixar aplicativo"
        onClick={onApk}
      >
        <Smartphone size={16} />
      </button>
    </span>
  );
}

export function ApkPrompt({
  onClose,
  onOpenSettings,
}: {
  onClose: () => void;
  onOpenSettings?: () => void;
}) {
  const [version, setVersion] = useState("");
  const [ready, setReady] = useState(false);
  useEffect(() => {
    api<{ available?: boolean; version_name?: string }>("/api/mobile/app-version/")
      .then((data) => setVersion(data.available && data.version_name ? data.version_name : ""))
      .catch(() => setVersion(""))
      .finally(() => setReady(true));
  }, []);
  function download() {
    const link = document.createElement("a");
    link.href = "/api/mobile/app-download/";
    document.body.appendChild(link);
    link.click();
    link.remove();
    onClose();
  }
  return (
    <Panel title="Baixar aplicativo para Android?" onClose={onClose}>
      <div className="panel-body">
        <p>
          {!ready
            ? "Consultando a versão…"
            : version
              ? `Versão ${version}`
              : "Nenhuma versão publicada."}
        </p>
        <div className="detail-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            Cancelar
          </button>
          {onOpenSettings && (
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
            >
              Ver configurações
            </button>
          )}
          <button type="button" className="button primary" disabled={!version} onClick={download}>
            Sim
          </button>
        </div>
      </div>
    </Panel>
  );
}
