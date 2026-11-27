import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarOff,
  Search,
  Smartphone,
  Umbrella,
} from "lucide-react";
import { dateTime, specialties } from "../api";
import { Avatar, Badge } from "../components";
import { LocationHistoryButton } from "../locationHistory";
import { ApkPrompt, teamMatches } from "../teamTools";
import type { Company, Team, Tech } from "../types";
import { TeamAbsences, type AbsenceSeed } from "./TeamAbsences";
import { TeamHolidays } from "./TeamHolidays";
import "./team.css";

type Tab = "team" | "absences" | "calendar" | "app";
export function TeamPage({
  team,
  directory,
  company,
  canManageAbsences,
  canEditAbsences = false,
  canViewLocationHistory,
  onChanged,
  onOpenAppointment,
  onOpenAppSettings,
}: {
  team: Team[];
  directory: Tech[];
  company: Company;
  canManageAbsences: boolean;
  canEditAbsences?: boolean;
  canViewLocationHistory: boolean;
  onChanged: () => void;
  onOpenAppointment: (id: number) => void;
  onOpenAppSettings?: () => void;
}) {
  const [tab, setTab] = useState<Tab>("team");
  const [selected, setSelected] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [apk, setApk] = useState(false);
  const [seed, setSeed] = useState<AbsenceSeed>();
  const input = useRef<HTMLInputElement>(null);
  const tabs: { id: Tab; label: string }[] = [
    { id: "team", label: "Equipe" },
    ...(canManageAbsences
      ? [
          { id: "absences" as const, label: "Indisponibilidades / férias" },
          { id: "calendar" as const, label: "Gerenciar calendário" },
        ]
      : []),
    { id: "app", label: "Aplicativo" },
  ];
  useEffect(() => {
    if (searchOpen) input.current?.focus();
  }, [searchOpen]);
  useEffect(() => {
    if (tab === "app" || selected !== null) return;
    const find = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        document.querySelector("dialog[open]")
      )
        return;
      if (event.key === "Escape") {
        setQuery("");
        setSearchOpen(false);
        return;
      }
      if (
        target?.closest(
          "input, textarea, select, [contenteditable]:not([contenteditable=false])",
        )
      )
        return;
      if (event.key === "Backspace" && searchOpen) {
        event.preventDefault();
        setQuery((value) => value.slice(0, -1));
        return;
      }
      if (
        event.key.length !== 1 ||
        (event.key === " " && target?.closest("button, a"))
      )
        return;
      event.preventDefault();
      setSearchOpen(true);
      setQuery((value) => value + event.key);
    };
    window.addEventListener("keydown", find);
    return () => window.removeEventListener("keydown", find);
  }, [tab, searchOpen, selected]);
  function changeTab(next: Tab) {
    setTab(next);
    setSelected(null);
  }
  function absence(technician: number, kind: AbsenceSeed["kind"]) {
    setSeed({ technician, kind, nonce: Date.now() });
    setQuery("");
    setSearchOpen(false);
    changeTab("absences");
  }
  const shown = [...team]
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
    .filter((tech) =>
      teamMatches(
        [
          tech.name,
          specialties[tech.specialty] || "",
          tech.client,
          tech.vehicle,
          tech.next?.client || "",
        ],
        query,
      ),
    );
  const detail = team.find((tech) => tech.id === selected);
  return (
    <section className="team-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">ACOMPANHAMENTO</span>
          <h1>Equipe</h1>
          <p>Status e disponibilidade dos técnicos.</p>
        </div>
        {tab !== "app" && selected === null && (
          <div className="team-page-search">
            {searchOpen && (
              <input
                ref={input}
                type="search"
                aria-label="Pesquisar técnico ou período"
                placeholder="Pesquisar"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            )}
            <button
              type="button"
              className="icon-button"
              aria-label="Pesquisar equipe"
              aria-expanded={searchOpen}
              onClick={() => {
                setSearchOpen((value) => !value);
                setQuery("");
              }}
            >
              <Search size={18} />
            </button>
          </div>
        )}
      </div>
      <div
        className="page-tabs"
        role="tablist"
        aria-label="Equipe"
        onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
            return;
          event.preventDefault();
          const index = tabs.findIndex((item) => item.id === tab);
          const next =
            tabs[
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? tabs.length - 1
                  : (index +
                      (event.key === "ArrowRight" ? 1 : tabs.length - 1)) %
                    tabs.length
            ].id;
          changeTab(next);
          event.currentTarget
            .querySelector<HTMLButtonElement>(`#team-tab-${next}`)
            ?.focus();
        }}
      >
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`team-tab-${item.id}`}
            aria-controls={`team-panel-${item.id}`}
            aria-selected={tab === item.id}
            tabIndex={tab === item.id ? 0 : -1}
            className={tab === item.id ? "active" : ""}
            onClick={() => changeTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`team-panel-${tab}`}
        aria-labelledby={`team-tab-${tab}`}
      >
        {tab === "team" &&
          (detail ? (
            <TeamDetail
              tech={detail}
              canViewLocationHistory={canViewLocationHistory}
              onBack={() => setSelected(null)}
              onOpenAppointment={onOpenAppointment}
            />
          ) : (
            <ul className="team-compact-list" aria-label="Técnicos">
              {shown.map((tech) => (
                <li key={tech.id}>
                  <Avatar
                    name={tech.name}
                    color={tech.color}
                    image={tech.avatar_thumb_url}
                    preview={tech.avatar_url}
                  />
                  <button
                    type="button"
                    className="team-person-open"
                    aria-label={`Detalhes de ${tech.name}`}
                    onClick={() => setSelected(tech.id)}
                  >
                    <span>
                      <strong>{tech.name}</strong>
                      <small>
                        {specialties[tech.specialty] || tech.specialty} ·{" "}
                        {tech.presence?.online ? "Online" : "Offline"}
                      </small>
                    </span>
                    <span className="team-current-client">
                      {tech.client || "Nenhum atendimento em execução"}
                    </span>
                    <Badge status={tech.status} />
                  </button>
                  {canManageAbsences && (
                    <div className="team-row-shortcuts">
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`Indisponibilidade de ${tech.name}`}
                        title="Registrar indisponibilidade"
                        onClick={() => absence(tech.id, "leave")}
                      >
                        <CalendarOff size={18} />
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`Férias de ${tech.name}`}
                        title="Registrar férias"
                        onClick={() => absence(tech.id, "vacation")}
                      >
                        <Umbrella size={18} />
                      </button>
                    </div>
                  )}
                </li>
              ))}
              {!shown.length && (
                <li className="muted">
                  {query.trim()
                    ? "Nenhum técnico encontrado."
                    : "Nenhum técnico disponível para consulta."}
                </li>
              )}
            </ul>
          ))}
        {tab === "absences" && canManageAbsences && (
          <TeamAbsences
            directory={directory}
            company={company}
            canEdit={canManageAbsences}
            canEditAbsences={canEditAbsences}
            seed={seed}
            query={query}
            onChanged={onChanged}
            onSeedClear={() => setSeed(undefined)}
          />
        )}
        {tab === "calendar" && canManageAbsences && (
          <TeamHolidays canEdit={canManageAbsences} onChanged={onChanged} />
        )}
        {tab === "app" && (
          <section className="team-app">
            <Smartphone size={28} />
            <h2>Aplicativo Android</h2>
            <p>Consulte a versão publicada e baixe o APK.</p>
            <div className="detail-actions">
              <button
                type="button"
                className="button primary"
                onClick={() => setApk(true)}
              >
                Baixar aplicativo
              </button>
              {onOpenAppSettings && (
                <button
                  type="button"
                  className="button secondary"
                  onClick={onOpenAppSettings}
                >
                  Ver configurações
                </button>
              )}
            </div>
          </section>
        )}
      </div>
      {apk && (
        <ApkPrompt
          onClose={() => setApk(false)}
          onOpenSettings={onOpenAppSettings}
        />
      )}
    </section>
  );
}

function TeamDetail({
  tech,
  canViewLocationHistory,
  onBack,
  onOpenAppointment,
}: {
  tech: Team;
  canViewLocationHistory: boolean;
  onBack: () => void;
  onOpenAppointment: (id: number) => void;
}) {
  return (
    <section className="team-person-detail">
      <button
        type="button"
        className="button secondary"
        autoFocus
        onClick={onBack}
      >
        <ArrowLeft size={16} />
        Voltar à equipe
      </button>
      <header>
        <Avatar
          name={tech.name}
          color={tech.color}
          image={tech.avatar_thumb_url}
          preview={tech.avatar_url}
        />
        <div>
          <h2>{tech.name}</h2>
          <span className="muted">
            {specialties[tech.specialty] || tech.specialty}
          </span>
        </div>
        <Badge status={tech.status} />
      </header>
      <dl>
        <dt>Conexão do aplicativo</dt>
        <dd>
          {tech.presence?.online ? "Online" : "Offline"} ·{" "}
          {tech.mobile_available ? "Liberado" : "Indisponível pelo gerente"}
        </dd>
        <dt>Último contato</dt>
        <dd>
          {tech.presence?.last_seen_at
            ? dateTime(tech.presence.last_seen_at)
            : "Ainda não conectou"}
        </dd>
        <dt>Online desde</dt>
        <dd>
          {tech.presence?.online_since
            ? `${dateTime(tech.presence.online_since)} · há ${Math.max(0, Math.floor((Date.now() - Date.parse(tech.presence.online_since)) / 60000))} min`
            : "—"}
        </dd>
        <dt>Última consulta em segundo plano</dt>
        <dd>
          {tech.presence?.last_delivery_at
            ? dateTime(tech.presence.last_delivery_at)
            : "—"}
        </dd>
        <dt>Atendimento atual</dt>
        <dd>{tech.client || "Nenhum em execução"}</dd>
        <dt>Veículo em uso</dt>
        <dd>{tech.vehicle || "Nenhum veículo em uso registrado"}</dd>
        <dt>Próximo atendimento</dt>
        <dd>
          {tech.next
            ? `${dateTime(tech.next.starts_at)} · ${tech.next.client}`
            : "Sem próximos atendimentos"}
        </dd>
        <dt>Última localização</dt>
        <dd>
          {tech.location ? (
            <>
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${tech.location.latitude},${tech.location.longitude}`}
                target="_blank"
                rel="noreferrer"
              >
                Ver no mapa <ArrowUpRight size={13} />
              </a>
              <small>
                {tech.location.address && (
                  <>
                    {tech.location.address}
                    <br />
                    <a
                      href="https://www.openstreetmap.org/copyright"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Endereço aproximado · OpenStreetMap
                    </a>
                    <br />
                  </>
                )}
                {dateTime(tech.location.at)} · ±
                {Math.round(tech.location.accuracy)} m{" "}
                {tech.location.stale ? "· desatualizada" : ""}
              </small>
            </>
          ) : (
            "Ainda não recebida"
          )}
        </dd>
      </dl>
      <div className="detail-actions">
        {canViewLocationHistory && (
          <LocationHistoryButton id={tech.id} name={tech.name} />
        )}
        {(tech.appointment || tech.next) && (
          <button
            type="button"
            className="button secondary"
            onClick={() => onOpenAppointment(tech.appointment || tech.next!.id)}
          >
            Abrir atendimento <ArrowUpRight size={16} />
          </button>
        )}
      </div>
    </section>
  );
}
