import { useCallback, useEffect, useRef, useState } from "react";
import { LockKeyhole, LockKeyholeOpen } from "lucide-react";
import { api, send } from "./api";
import { ErrorBox, Panel } from "./components";
import type { User } from "./types";

export type LockState = {
  version: number;
  active: boolean;
  starts_on: string | null;
  ends_on: string | null;
  starts_at: string | null;
  expires_at: string | null;
  actor: string;
  server_now?: string;
};
export const LOCK_CHANGED = "agenda-lock-changed";
const label = (day: string | null) =>
  day ? day.split("-").reverse().join("/") : "";
export function useAgendaLock(user: User | null, request: typeof api = api) {
  const [state, setState] = useState<LockState | null>(null),
    [notice, setNotice] = useState<"blocked" | "released" | null>(null),
    [opened, setOpened] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const last = useRef<LockState | null>(null),
    generation = useRef(0);
  const receive = useCallback((next: LockState) => {
    const previous = last.current;
    last.current = next;
    setState(next);
    if (next.active && (!previous?.active || previous.version !== next.version))
      setNotice("blocked");
    else if (!next.active && previous?.active) setNotice("released");
  }, []);
  useEffect(() => {
    if (notice !== "released") return;
    const timer = setTimeout(() => {
      setNotice((current) => (current === "released" ? null : current));
    }, 10000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    last.current = null;
    setState(null);
    setNotice(null);
    setOpened(false);
    setError("");
    if (!user) return;
    const epoch = ++generation.current;
    let busy = false,
      alive = true;
    const load = async () => {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const next = await request<LockState>("/api/agenda-lock/");
        if (alive && generation.current === epoch) receive(next);
      } catch {
      } finally {
        busy = false;
      }
    };
    const visible = () => void load();
    void load();
    const timer = setInterval(visible, 7000);
    window.addEventListener("focus", visible);
    window.addEventListener(LOCK_CHANGED, visible);
    document.addEventListener("visibilitychange", visible);
    return () => {
      alive = false;
      generation.current++;
      clearInterval(timer);
      window.removeEventListener("focus", visible);
      window.removeEventListener(LOCK_CHANGED, visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [user?.id, receive, request]);
  useEffect(() => {
    if (!state?.active || !state.expires_at) return;
    const remaining =
      Date.parse(state.expires_at) -
      (state.server_now ? Date.parse(state.server_now) : Date.now());
    const timer = setTimeout(
      () => receive({ ...state, active: false }),
      Math.max(0, Math.min(remaining, 2147483647)),
    );
    return () => clearTimeout(timer);
  }, [state, receive]);
  const blocked = useCallback(
    (start: string, end?: string) => {
      if (
        user?.capabilities.manage_agenda_lock ||
        !state?.active ||
        !state.starts_at ||
        !state.expires_at
      )
        return false;
      const a = Date.parse(start),
        b = end ? Date.parse(end) : a + 1;
      return (
        Number.isFinite(a) &&
        a < Date.parse(state.expires_at) &&
        b > Date.parse(state.starts_at)
      );
    },
    [state, user?.capabilities.manage_agenda_lock],
  );
  async function save(days?: number) {
    if (!state) return;
    setBusy(true);
    setError("");
    const epoch = generation.current;
    try {
      const next = await request<LockState>("/api/agenda-lock/", {
        body: JSON.stringify({
          version: state.version,
          ...(days ? { days } : {}),
        }),
        method: days ? "POST" : "DELETE",
      });
      if (generation.current === epoch) {
        receive(next);
        setOpened(false);
      }
    } catch (failure) {
      if (generation.current === epoch) {
        setError((failure as Error).message);
        try {
          receive(await request<LockState>("/api/agenda-lock/"));
        } catch {}
      }
    } finally {
      if (generation.current === epoch) setBusy(false);
    }
  }
  return {
    state,
    notice,
    setNotice,
    opened,
    setOpened,
    busy,
    error,
    save,
    blocked,
    canManage: !!user?.capabilities.manage_agenda_lock,
  };
}
type Controller = ReturnType<typeof useAgendaLock>;
export function AgendaLockButton({ lock }: { lock: Controller }) {
  if (!lock.canManage) return null;
  return (
    <button
      type="button"
      className="icon-button agenda-lock-button"
      aria-label={lock.state?.active ? "Liberar agenda" : "Bloquear agenda"}
      title={lock.state?.active ? "Liberar agenda" : "Bloquear agenda"}
      disabled={!lock.state}
      onClick={() => lock.setOpened(true)}
    >
      {lock.state?.active ? (
        <LockKeyhole size={18} />
      ) : (
        <LockKeyholeOpen size={18} />
      )}
    </button>
  );
}
export function AgendaLockBanner({ lock }: { lock: Controller }) {
  if (!lock.state?.active) return null;
  return (
    <div className="agenda-lock-banner" role="status">
      <LockKeyhole size={16} />
      <span>
        Agenda bloqueada pela gerência · {label(lock.state.starts_on)} até{" "}
        {label(lock.state.ends_on)}
        {lock.canManage
          ? " · Você pode alterar atendimentos."
          : " · Disponível para consulta."}
      </span>
    </div>
  );
}
export function AgendaLockDialogs({ lock }: { lock: Controller }) {
  if (lock.opened && lock.canManage)
    return (
      <Panel
        className="agenda-lock-dialog"
        title={lock.state?.active ? "Liberar agenda" : "Bloquear agenda"}
        subtitle="Controle temporário de alterações"
        onClose={() => lock.setOpened(false)}
      >
        <div className="panel-body">
          <ErrorBox message={lock.error} />
          {lock.state?.active ? (
            <>
              <p>
                Bloqueio de {label(lock.state.starts_on)} até{" "}
                {label(lock.state.ends_on)}. Deseja liberar alterações para a
                equipe?
              </p>
              <div className="detail-actions">
                <button
                  type="button"
                  className="button secondary"
                  disabled={lock.busy}
                  onClick={() => lock.setOpened(false)}
                >
                  Voltar
                </button>
                <button
                  type="button"
                  className="button primary"
                  disabled={lock.busy}
                  onClick={() => void lock.save()}
                >
                  Liberar agenda
                </button>
              </div>
            </>
          ) : (
            <>
              <p>
                Escolha quantos dias bloquear, contando hoje como o primeiro
                dia.
              </p>
              <div className="agenda-lock-days" aria-label="Dias de bloqueio">
                {[1, 2, 3, 4, 5, 6, 7].map((day) => (
                  <button
                    type="button"
                    className="button secondary"
                    key={day}
                    disabled={lock.busy}
                    onClick={() => void lock.save(day)}
                    aria-label={`Bloquear ${day} ${day === 1 ? "dia" : "dias"}`}
                  >
                    {day}
                  </button>
                ))}
              </div>
              <p className="muted">
                O bloqueio termina ao final do último dia. Usuários autorizados
                podem alterar a agenda e liberar antes. A execução e a
                sincronização dos técnicos continuam disponíveis.
              </p>
            </>
          )}
        </div>
      </Panel>
    );
  if (!lock.notice) return null;
  return (
    <Panel
      className="agenda-lock-dialog"
      title={
        lock.notice === "blocked"
          ? "Agenda bloqueada momentaneamente"
          : "Agenda liberada"
      }
      onClose={() => lock.setNotice(null)}
    >
      <div className="panel-body">
        <div className={`agenda-lock-intro ${lock.notice}`}>
          <span className="agenda-lock-symbol">
            {lock.notice === "blocked" ? (
              <LockKeyhole size={28} />
            ) : (
              <LockKeyholeOpen size={28} />
            )}
          </span>
          <p>
            {lock.notice === "blocked"
              ? `A gerência bloqueou alterações de ${label(lock.state?.starts_on || null)} até ${label(lock.state?.ends_on || null)}. Os atendimentos continuam disponíveis para consulta.`
              : "O bloqueio terminou. As alterações voltaram a seguir suas permissões habituais."}
          </p>
        </div>
        <div className="detail-actions">
          <button
            type="button"
            className="button primary"
            autoFocus
            onClick={() => lock.setNotice(null)}
          >
            OK
          </button>
        </div>
      </div>
    </Panel>
  );
}
