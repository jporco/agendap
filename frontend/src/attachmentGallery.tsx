import { lazy, Suspense, useId, useRef, useState } from "react";
import { FileText, ImageOff, PenLine, Trash2 } from "lucide-react";
import { dateTime } from "./api";
import type { Attachment } from "./types";
import { Panel } from "./components";
import { createPortal } from "react-dom";
import "./attachmentGallery.css";

const AttachmentViewer = lazy(() => import("./attachmentViewer"));
const categories = ["reference", "before", "during", "after", "document"];
const labels: Record<string, string> = {
  reference: "Fotos do agendamento",
  before: "Antes do atendimento",
  during: "Durante o atendimento",
  after: "Depois do atendimento",
  document: "Fotos e anexos anteriores",
};

function Thumbnail({ attachment }: { attachment: Attachment }) {
  const [failed, setFailed] = useState(false);
  // The existing authenticated file endpoint also authorizes thumbnails.
  const url = new URL(attachment.url, window.location.href);
  url.searchParams.set("thumbnail", "1");
  return failed ? (
    <span className="attachment-gallery-unavailable">
      <ImageOff size={24} aria-hidden="true" /> Prévia indisponível
    </span>
  ) : (
    <img
      src={url.href}
      alt=""
      width={240}
      height={160}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}

/** Presentation only: permissions and mutations remain with the caller/server. */
export function AttachmentGallery({
  attachments,
  busy = false,
  onEdit,
  onRemove,
}: {
  attachments: Attachment[];
  busy?: boolean;
  onEdit?: (attachment: Attachment) => void;
  onRemove?: (attachment: Attachment) => void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const groups = [
    ...categories,
    ...new Set(
      attachments
        .map((row) => row.category)
        .filter((key) => !categories.includes(key)),
    ),
  ];
  const images = groups.flatMap((category) =>
    attachments.filter(
      (row) =>
        row.category === category && row.content_type.startsWith("image/"),
    ),
  );
  const active = images.find((row) => row.id === selected);
  return (
    <div
      className="attachment-gallery"
      ref={root}
      tabIndex={-1}
      aria-label="Galeria de anexos"
    >
      {!attachments.length && (
        <p className="form-note">Nenhum anexo neste atendimento.</p>
      )}
      {groups.map((category) => {
        const rows = attachments.filter((row) => row.category === category);
        if (!rows.length) return null;
        return (
          <section
            className="attachment-gallery-group"
            key={category}
            aria-labelledby={`${id}-${category}`}
          >
            <h3 id={`${id}-${category}`}>
              {category === "document" &&
              rows.every((row) => row.content_type.startsWith("image/"))
                ? "Fotos adicionais"
                : labels[category] || "Outros anexos"}
              <span aria-hidden="true">
                {category === "reference" ? "Referência · " : ""}
                {rows.length}
              </span>
            </h3>
            <div className="attachment-gallery-grid">
              {rows.map((row) => (
                <article key={row.id}>
                  {row.content_type.startsWith("image/") ? (
                    <button
                      type="button"
                      className="attachment-gallery-preview"
                      aria-label={`Visualizar foto: ${row.name}`}
                      onClick={(event) => {
                        origin.current = event.currentTarget;
                        setSelected(row.id);
                      }}
                    >
                      <Thumbnail
                        key={`${row.id}-${row.url}-${row.version}`}
                        attachment={row}
                      />
                    </button>
                  ) : (
                    <a
                      className="attachment-gallery-preview"
                      href={row.url}
                      download
                      aria-label={`Baixar documento: ${row.name}`}
                    >
                      <FileText size={28} aria-hidden="true" />
                      <span>Baixar documento</span>
                    </a>
                  )}
                  <strong title={row.name}>{row.name}</strong>
                  <small>
                    {row.uploaded_by} · {dateTime(row.uploaded_at)}
                  </small>
                  {((onEdit && row.can_edit) ||
                    (onRemove && row.can_remove)) && (
                    <div className="attachment-gallery-actions">
                      {onEdit && row.can_edit && (
                        <button
                          type="button"
                          className="text-button"
                          disabled={busy}
                          onClick={() => onEdit(row)}
                        >
                          <PenLine size={14} aria-hidden="true" />
                          Editar descrição
                        </button>
                      )}
                      {onRemove && row.can_remove && (
                        <button
                          type="button"
                          className="text-button danger-text"
                          disabled={busy}
                          onClick={() => onRemove(row)}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                          Retirar
                        </button>
                      )}
                    </div>
                  )}
                </article>
              ))}
            </div>
          </section>
        );
      })}
      {active && (
        <Suspense
          fallback={createPortal(
            <Panel
              title="Visualizador de foto"
              onClose={() => setSelected(null)}
            >
              <p className="panel-body" role="status">
                Abrindo visualizador…
              </p>
            </Panel>,
            document.body,
          )}
        >
          <AttachmentViewer
            attachments={images}
            selectedId={active.id}
            onSelect={setSelected}
            onClose={() => setSelected(null)}
            returnFocus={() =>
              (origin.current?.isConnected
                ? origin.current
                : root.current
              )?.focus({ preventScroll: true })
            }
          />
        </Suspense>
      )}
    </div>
  );
}
