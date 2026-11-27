import { useEffect, useRef, useState } from "react";
import { Camera, KeyRound, LogOut } from "lucide-react";
import {
  Avatar,
  Panel,
  Field,
  PasswordInput,
  ErrorBox,
  Submit,
} from "./components";
import { send, setCsrf } from "./api";
import type { User } from "./types";
import "./profileAccount.css";

export function ProfileAccount({
  user,
  onPhoto,
  profileLabel,
  onLogout,
}: {
  user: User;
  onPhoto: () => void;
  profileLabel: string;
  onLogout: () => Promise<void>;
}) {
  const [menu, setMenu] = useState(false),
    [open, setOpen] = useState(false);
  const [password, setPassword] = useState(""),
    [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false),
    [done, setDone] = useState(false),
    [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menu) return;
    root.current
      ?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
      ?.focus();
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setMenu(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMenu(false);
        trigger.current?.focus();
      }
      if (event.key === "Tab") setMenu(false);
      if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const items = [
          ...(root.current?.querySelectorAll<HTMLButtonElement>(
            '[role="menuitem"]:not(:disabled)',
          ) || []),
        ];
        const index = items.indexOf(
          document.activeElement as HTMLButtonElement,
        );
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? items.length - 1
              : (index + (event.key === "ArrowUp" ? -1 : 1) + items.length) %
                items.length;
        items[next]?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
    };
  }, [menu]);
  const close = () => {
    if (!busy) {
      setOpen(false);
      setPassword("");
      setConfirmation("");
      trigger.current?.focus();
    }
  };
  return (
    <>
      <div className="profile-account" ref={root}>
        <button
          ref={trigger}
          type="button"
          className="icon-button profile-photo-trigger"
          aria-label="Minha conta"
          aria-haspopup="menu"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          <Avatar
            name={user.name}
            image={user.avatar_thumb_url}
            preview={user.avatar_url}
            small
          />
        </button>
        {menu && (
          <div
            role="menu"
            aria-label="Minha conta"
            className="profile-account-menu"
          >
            <div className="profile-account-identity" role="presentation">
              <Avatar name={user.name} image={user.avatar_thumb_url} small />
              <span><strong>{user.name}</strong><small>{profileLabel}</small></span>
            </div>
            <button
              type="button"
              role="menuitem"
              disabled={!!user.read_only}
              onClick={() => {
                setMenu(false);
                onPhoto();
              }}
            >
              <Camera size={16} />
              Alterar foto
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(false);
                setError("");
                setDone(false);
                setOpen(true);
              }}
            >
              <KeyRound size={16} />
              Alterar senha
            </button>
            <button type="button" role="menuitem" className="profile-account-signout"
              onClick={() => { setMenu(false); void onLogout(); }}>
              <LogOut size={16} />
              Sair da conta
            </button>
          </div>
        )}
      </div>
      {open && (
        <Panel title="Alterar minha senha" onClose={close}>
          <form
            className="panel-body profile-password-form"
            onSubmit={async (event) => {
              event.preventDefault();
              if (busy || done) return;
              setError("");
              if (password !== confirmation) {
                setError("As senhas não coincidem.");
                return;
              }
              setBusy(true);
              try {
                const result = await send<{ csrf: string }>(
                  "/api/profile/password/",
                  { new_password: password, confirmation },
                );
                setCsrf(result.csrf);
                setPassword("");
                setConfirmation("");
                setDone(true);
              } catch (failure) {
                setError(
                  failure instanceof Error
                    ? failure.message
                    : "Não foi possível alterar a senha.",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            {done ? (
              <p role="status">Senha alterada com sucesso.</p>
            ) : (
              <>
                <Field label="Nova senha">
                  <PasswordInput
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete="new-password"
                    minLength={8}
                    maxLength={128}
                    required
                    disabled={busy}
                  />
                </Field>
                <Field label="Confirmar nova senha">
                  <PasswordInput
                    value={confirmation}
                    onChange={(event) => setConfirmation(event.target.value)}
                    autoComplete="new-password"
                    maxLength={128}
                    required
                    disabled={busy}
                  />
                </Field>
                <p className="muted">
                  Use pelo menos 8 caracteres. Evite senhas comuns.
                </p>
                <ErrorBox message={error} />
              </>
            )}
            <div className="dialog-actions">
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={close}
              >
                {done ? "Fechar" : "Cancelar"}
              </button>
              {!done && <Submit busy={busy}>Salvar senha</Submit>}
            </div>
          </form>
        </Panel>
      )}
    </>
  );
}
