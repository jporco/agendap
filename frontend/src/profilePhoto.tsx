import { useState } from "react";
import { AvatarCrop } from "./avatarCrop";
import { api, send } from "./api";
import { Avatar, ErrorBox, Panel, Submit } from "./components";
import type { User } from "./types";

export function ProfilePhoto({
  user,
  onClose,
  onSaved,
}: {
  user: User;
  onClose: () => void;
  onSaved: (user: User) => void;
}) {
  const [current, setCurrent] = useState(user),
    [upload, setUpload] = useState<string | null>(null),
    [remove, setRemove] = useState(false),
    [busy, setBusy] = useState(false),
    [crop, setCrop] = useState<File | null>(null),
    [error, setError] = useState("");
  return (
    <Panel
      title="Minha foto"
      subtitle={user.name || user.username}
      onClose={onClose}
    >
      <form
        className="panel-body"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || !!crop || (!upload && !remove)) return;
          setBusy(true);
          setError("");
          try {
            onSaved(
              await send<User>(
                "/api/profile/photo/",
                {
                  avatar_expected: current.avatar_revision || null,
                  ...(remove
                    ? { avatar_remove: true }
                    : { avatar_upload: upload }),
                },
                "PATCH",
              ),
            );
            onClose();
          } catch (failure) {
            setError((failure as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="profile-photo-edit">
          <Avatar
            name={user.name || user.username}
            color={user.color}
            image={remove ? null : upload || current.avatar_thumb_url}
            preview={upload || current.avatar_url}
          />
          <label className="field">
            <span>Foto de perfil</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={busy || !!crop}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                setError("");
                setCrop(file);
              }}
            />
            <small>JPEG, PNG ou WebP · até 20 MB</small>
          </label>
        </div>
        {crop && <AvatarCrop file={crop} onCancel={() => setCrop(null)} onApply={(image) => {
          setUpload(image); setRemove(false); setCrop(null);
        }} />}
        <ErrorBox message={error} />
        <div className="profile-photo-actions">
          <button
            type="button"
            className="button secondary"
            disabled={busy || !!crop}
            onClick={() => {
              setUpload(null);
              setRemove(true);
            }}
          >
            Remover foto
          </button>
          {error && (
            <button
              type="button"
              className="button secondary"
              disabled={busy || !!crop}
              onClick={async () => {
                try {
                  setCurrent(await api<User>("/api/profile/photo/"));
                  setError("");
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              Recarregar foto
            </button>
          )}
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={onClose}
          >
            Voltar
          </button>
          <Submit busy={busy} disabled={!!crop || (!upload && !remove)}>
            Salvar foto
          </Submit>
        </div>
      </form>
    </Panel>
  );
}
