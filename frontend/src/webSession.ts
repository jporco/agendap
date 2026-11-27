import { useEffect } from "react";
import { api, AUTH_EXPIRED, setCsrf } from "./api";

/** Independent of calendar refresh. A sleeping tab checks again on return. */
export function useWebSession(userId: number | null, expire: () => void) {
  useEffect(() => {
    if (userId === null) return;
    let active = true,
      busy = false;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const end = () => {
      if (active) {
        active = false;
        expire();
      }
    };
    async function check() {
      if (!active || busy) return;
      busy = true;
      try {
        const value = await api<{
          csrf: string;
          user: { id: number } | null;
          expires_at?: string;
          server_now?: string;
        }>("/api/session/");
        if (!active) return;
        if (!value.user || value.user.id !== userId) {
          end();
          return;
        }
        setCsrf(value.csrf);
        clearTimeout(deadline);
        if (value.expires_at) {
          const remaining =
            Date.parse(value.expires_at) -
            (value.server_now ? Date.parse(value.server_now) : Date.now());
          if (remaining <= 0) end();
          else deadline = setTimeout(end, Math.min(remaining, 2147483647));
        }
      } catch {
        /* A network outage is not proof of an invalid session. */
      } finally {
        busy = false;
      }
    }
    const visible = () => {
      if (!document.hidden) void check();
    };
    window.addEventListener(AUTH_EXPIRED, end);
    window.addEventListener("focus", visible);
    window.addEventListener("pageshow", visible);
    document.addEventListener("visibilitychange", visible);
    const poll = setInterval(visible, 30000);
    void check();
    return () => {
      active = false;
      clearInterval(poll);
      clearTimeout(deadline);
      window.removeEventListener(AUTH_EXPIRED, end);
      window.removeEventListener("focus", visible);
      window.removeEventListener("pageshow", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [userId, expire]);
}
