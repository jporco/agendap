import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { createPortal } from "react-dom";
import { api, send } from "./api";
import { AttachmentGallery } from "./attachmentGallery";
import { ErrorBox, Field, Panel } from "./components";
import type { Appointment, Attachment } from "./types";

/** Controlled list shared by the attachment tab and the completion form. */
export function AppointmentPhotoGallery({
  appointmentId,
  attachments,
  onAttachmentsChange,
  onChanged,
  busy: parentBusy = false,
  onBusyChange,
}: {
  appointmentId: number;
  attachments: Attachment[];
  onAttachmentsChange: Dispatch<SetStateAction<Attachment[]>>;
  onChanged: (appointment: Appointment) => void;
  busy?: boolean;
  onBusyChange?: (value: boolean) => void;
}) {
  const [action, setAction] = useState<{
    id: number;
    version: number;
    kind: "edit" | "remove";
  } | null>(null);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState("");
  const selected = attachments.find((row) => row.id === action?.id);
  const permitted =
    selected &&
    (action?.kind === "edit" ? selected.can_edit : selected.can_remove);
  const stale = !!selected && selected.version !== action?.version;
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);
  useEffect(() => {
    setAction(null);
    setError("");
  }, [appointmentId]);

  async function save() {
    if (
      !selected ||
      !action ||
      !permitted ||
      stale ||
      parentBusy ||
      saving.current
    )
      return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      if (action.kind === "edit") {
        const updated = await send<Partial<Attachment>>(
          selected.url,
          { version: action.version, description },
          "PATCH",
        );
        onAttachmentsChange((current) =>
          current.map((row) =>
            row.id === selected.id ? { ...row, ...updated } : row,
          ),
        );
      } else {
        await send(selected.url, { version: action.version }, "DELETE");
        onAttachmentsChange((current) =>
          current.filter((row) => row.id !== selected.id),
        );
      }
      // The mutation is committed. Never present a refresh failure as a failed save.
      setAction(null);
      try {
        onChanged(
          await api<Appointment>(`/api/appointments/${appointmentId}/`),
        );
      } catch {
        setError(
          "Alteração salva. Não foi possível atualizar o resumo do atendimento; confira-o novamente antes de concluir.",
        );
      }
    } catch (failure) {
      setError((failure as Error).message);
      const status = (failure as Error & { status?: number }).status;
      if (status === 403 || status === 404 || status === 409) {
        // Refresh capabilities/version without silently retrying a rejected mutation.
        try {
          onAttachmentsChange(
            await api<Attachment[]>(
              `/api/appointments/${appointmentId}/attachments/`,
            ),
          );
        } catch {
          /* Keep the original server rejection visible. */
        }
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  const locked = busy || parentBusy;
  return (
    <>
      {!action && <ErrorBox message={error} />}
      <AttachmentGallery
        attachments={attachments}
        busy={locked}
        onEdit={(row) => {
          setDescription(row.description);
          setError("");
          setAction({ id: row.id, version: row.version, kind: "edit" });
        }}
        onRemove={(row) => {
          setError("");
          setAction({ id: row.id, version: row.version, kind: "remove" });
        }}
      />
      {action &&
        createPortal(
          <Panel
            title={
              action.kind === "edit" ? "Editar descrição" : "Retirar anexo"
            }
            subtitle={selected?.name}
            onClose={() => {
              if (!locked) setAction(null);
            }}
          >
            <div className="panel-body attachment-gallery-editor">
              <ErrorBox message={error} />
              {!permitted && (
                <p role="status">
                  Este anexo não está mais disponível para esta ação. Feche o
                  painel e confira a lista atualizada.
                </p>
              )}
              {stale && (
                <p role="status">
                  O anexo foi alterado por outra pessoa. Reabra a edição para
                  conferir a descrição atual antes de salvar.
                </p>
              )}
              {action.kind === "edit" ? (
                <Field label="Descrição do anexo">
                  <textarea
                    value={description}
                    maxLength={500}
                    rows={4}
                    disabled={locked || !permitted}
                    onChange={(event) => setDescription(event.target.value)}
                  />
                </Field>
              ) : (
                <p>
                  Retirar este anexo? A remoção fica registrada e ele não
                  contará para a conclusão.
                </p>
              )}
              <div className="button-row">
                <button
                  type="button"
                  className="button secondary"
                  autoFocus
                  data-initial-focus
                  disabled={locked}
                  onClick={() => setAction(null)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className={`button ${action.kind === "remove" ? "danger" : "primary"}`}
                  disabled={locked || !permitted || stale}
                  onClick={() => void save()}
                >
                  {busy
                    ? "Salvando…"
                    : action.kind === "edit"
                      ? "Salvar descrição"
                      : "Confirmar retirada"}
                </button>
              </div>
            </div>
          </Panel>,
          document.body,
        )}
    </>
  );
}
