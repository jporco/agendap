import { useEffect, useState } from "react";
import { api } from "./api";
import { PhotoDrop } from "./photoDrop";
import { ErrorBox, Field } from "./components";
import { AppointmentPhotoGallery } from "./appointmentPhotoGallery";
import type { Appointment, Attachment } from "./types";

export function ExecutionPhotos({
  item,
  onUpdated,
  onPending,
  onCount,
}: {
  item: Appointment;
  onUpdated: (item: Appointment) => void;
  onPending: (value: boolean) => void;
  onCount?: (value: number) => void;
}) {
  const [phase, setPhase] = useState("during"),
    [files, setFiles] = useState<{ file: File; phase: string }[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [attachments, setAttachments] = useState<Attachment[]>([]),
    [loaded, setLoaded] = useState(false),
    [galleryBusy, setGalleryBusy] = useState(false);
  const counts = attachments.reduce<Record<string, number>>((result, row) => {
    result[row.category] = (result[row.category] || 0) + 1;
    return result;
  }, {});
  useEffect(() => {
    if (!loaded) return;
    onCount?.(
      attachments.filter(
        (row) =>
          row.category !== "reference" && row.content_type.startsWith("image/"),
      ).length,
    );
  }, [attachments, loaded, onCount]);
  function count(rows: Attachment[]) {
    setAttachments(rows);
    setLoaded(true);
  }
  useEffect(() => {
    let active = true;
    setAttachments([]);
    setLoaded(false);
    setError("");
    api<Attachment[]>(`/api/appointments/${item.id}/attachments/`)
      .then((rows) => {
        if (active) count(rows);
      })
      .catch((failure) => {
        if (active) setError(failure.message);
      });
    return () => {
      active = false;
    };
  }, [item.id]);
  useEffect(() => {
    onPending(busy || galleryBusy || files.length > 0);
  }, [busy, galleryBusy, files.length, onPending]);
  async function upload() {
    setBusy(true);
    setError("");
    try {
      for (const entry of files) {
        const payload = new FormData();
        payload.append("file", entry.file);
        payload.append("category", entry.phase);
        const rows = await api<Attachment[]>(
          `/api/appointments/${item.id}/attachments/`,
          { method: "POST", body: payload },
        );
        count(rows);
        setFiles((current) => current.filter((row) => row !== entry));
      }
      onUpdated(await api<Appointment>(`/api/appointments/${item.id}/`));
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const labels: Record<string, string> = {
    before: "Antes",
    during: "Durante",
    after: "Depois",
  };
  return (
    <section className="execution-photo-editor" aria-label="Fotos da execução">
      <h3>Fotos do atendimento</h3>
      <div className="execution-photo-summary">
        {Object.entries(labels).map(([key, label]) => (
          <span key={key}>
            {label}: {counts[key] || 0}
          </span>
        ))}
      </div>
      <ErrorBox message={error} />
      {loaded && (
        <AppointmentPhotoGallery
          key={item.id}
          appointmentId={item.id}
          attachments={attachments}
          onAttachmentsChange={setAttachments}
          onChanged={onUpdated}
          busy={busy}
          onBusyChange={setGalleryBusy}
        />
      )}
      <Field label="Tipo da foto da execução">
        <select
          value={phase}
          disabled={busy || galleryBusy}
          onChange={(event) => setPhase(event.target.value)}
        >
          <option value="before">Antes do atendimento</option>
          <option value="during">Durante o atendimento</option>
          <option value="after">Depois do atendimento</option>
        </select>
      </Field>
      <PhotoDrop
        busy={busy || galleryBusy}
        onError={setError}
        onFiles={(selected) =>
          setFiles((current) => [
            ...current,
            ...selected.map((file) => ({ file, phase })),
          ])
        }
      />
      {files.map((entry, index) => (
        <div className="execution-photo-pending" key={index}>
          <span>
            {labels[entry.phase]} · {entry.file.name}
          </span>
          <button
            type="button"
            className="button secondary compact"
            disabled={busy || galleryBusy}
            onClick={() =>
              setFiles((current) => current.filter((row) => row !== entry))
            }
          >
            Retirar
          </button>
        </div>
      ))}
      {files.length > 0 && (
        <button
          type="button"
          className="button secondary"
          disabled={busy || galleryBusy}
          onClick={upload}
        >
          {busy ? "Enviando fotos…" : `Enviar ${files.length} foto(s)`}
        </button>
      )}
    </section>
  );
}
