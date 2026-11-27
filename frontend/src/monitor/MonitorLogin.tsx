import { useState } from "react";
import { ErrorBox, PasswordInput } from "../components";
import { monitorApi } from "./api";
import type { User } from "../types";

export function MonitorLogin({
  onEnter,
}: {
  onEnter: (user: User) => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="monitor-login"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setError("");
        const data = new FormData(event.currentTarget);
        try {
          onEnter(
            await monitorApi<User>("/api/monitor/login/", {
              method: "POST",
              body: JSON.stringify({
                username: String(data.get("username") || ""),
                password: String(data.get("password") || ""),
              }),
            }),
          );
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h1>Monitor</h1>
      <label className="field">
        <span>Usuário</span>
        <input name="username" autoComplete="username" required autoFocus />
      </label>
      <label className="field">
        <span>Senha</span>
        <PasswordInput
          name="password"
          autoComplete="current-password"
          required
        />
      </label>
      <ErrorBox message={error} />
      <button className="button primary" type="submit" disabled={busy}>
        Entrar
      </button>
    </form>
  );
}
