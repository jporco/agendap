import "./attachmentGallery.css";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ChevronLeft,
  ChevronRight,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
  Scan,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { dateTime } from "./api";
import type { Attachment } from "./types";

export type ViewerPhoto = Pick<Attachment,
  "id" | "name" | "description" | "uploaded_at" | "uploaded_by" | "url"
>;

function PhotoView({
  attachment,
  zoom,
  onZoom,
  rotation,
  onLoaded,
  caption,
}: {
  attachment: ViewerPhoto;
  zoom: number;
  onZoom: (change: number) => void;
  rotation: number;
  onLoaded: (value: boolean) => void;
  caption: ReactNode;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const zoomHandler = useRef(onZoom);
  zoomHandler.current = onZoom;
  const [bounds, setBounds] = useState({ width: 1, height: 1 });
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setBounds(entry.contentRect),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (zoom === 1) viewport.current?.scrollTo({ top: 0, left: 0 });
  }, [zoom, rotation]);
  const turned = rotation % 180 !== 0;
  const fit = Math.max(
    0,
    Math.min(
      (bounds.width - 32) / (turned ? natural.height : natural.width),
      Math.max(120, bounds.height - 144) /
        (turned ? natural.width : natural.height),
      1,
    ),
  );
  const width = natural.width * fit * zoom;
  const height = natural.height * fit * zoom;
  const loaded = natural.width > 0 && !failed;
  useEffect(() => {
    const photo = image.current;
    if (!photo || !loaded) return;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || !event.deltaY) return;
      event.preventDefault();
      event.stopPropagation();
      zoomHandler.current(-Math.sign(event.deltaY) * 0.25);
    };
    photo.addEventListener("wheel", wheel, { passive: false });
    return () => photo.removeEventListener("wheel", wheel);
  }, [loaded]);
  return (
    <div
      className="attachment-viewer-viewport"
      ref={viewport}
      tabIndex={0}
      role="region"
      aria-label="Foto ampliada, área de rolagem"
    >
      {failed ? (
        <div className="attachment-viewer-message" role="alert">
          <p>
            Não foi possível carregar a foto. Confira sua conexão e permissão de
            acesso.
          </p>
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              setFailed(false);
              setNatural({ width: 0, height: 0 });
              setAttempt((value) => value + 1);
            }}
          >
            Tentar novamente
          </button>
        </div>
      ) : (
        <div className="attachment-viewer-stage" aria-busy={!loaded}>
          {!loaded && (
            <p className="attachment-viewer-message" role="status">
              Carregando foto…
            </p>
          )}
          <div
            className="attachment-viewer-frame"
            style={{
              width: turned ? height : width,
              height: turned ? width : height,
            }}
          >
            <img
              ref={image}
              key={attempt}
              src={attachment.url}
              alt={attachment.description || attachment.name}
              draggable={false}
              decoding="async"
              style={{
                width,
                height,
                visibility: loaded ? "visible" : "hidden",
                transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
              }}
              onLoad={(event) => {
                setNatural({
                  width: event.currentTarget.naturalWidth,
                  height: event.currentTarget.naturalHeight,
                });
                onLoaded(true);
              }}
              onError={() => {
                setFailed(true);
                onLoaded(false);
              }}
            />
          </div>
        </div>
      )}
      {caption}
    </div>
  );
}

export default function AttachmentViewer({
  attachments,
  selectedId,
  onSelect,
  onClose,
  returnFocus,
  allowFullScreen = false,
}: {
  attachments: ViewerPhoto[];
  selectedId: number;
  onSelect: (id: number) => void;
  onClose: () => void;
  returnFocus: () => void;
  allowFullScreen?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const fallbackFocus = useRef(returnFocus);
  const id = useId();
  const [fullScreen, setFullScreen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [loadedId, setLoadedId] = useState<number | null>(null);
  const loaded = loadedId === selectedId;
  const index = attachments.findIndex((row) => row.id === selectedId);
  const attachment = attachments[index];
  useEffect(() => {
    setZoom(1);
    setRotation(0);
  }, [selectedId]);
  useEffect(() => {
    const origin = document.activeElement;
    const element = dialog.current;
    element?.showModal();
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      element?.close();
      if (
        origin instanceof HTMLElement &&
        origin.isConnected &&
        origin !== document.body &&
        !origin.closest("dialog.attachment-viewer")
      )
        origin.focus({ preventScroll: true });
      else fallbackFocus.current();
    };
  }, []);
  if (!attachment) return null;
  function move(direction: number) {
    if (attachments.length > 1)
      onSelect(
        attachments[
          (index + direction + attachments.length) % attachments.length
        ].id,
      );
  }
  return createPortal(
    <dialog
      ref={dialog}
      className={`attachment-viewer${fullScreen ? " is-fullscreen" : ""}`}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-caption ${id}-keys`}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onKeyDown={(event) => {
        // Keep shortcuts inside this topmost dialog, including when Detail is open.
        event.stopPropagation();
        if (event.key === "Tab") {
          const controls = [
            ...event.currentTarget.querySelectorAll<HTMLElement>(
              'button:not(:disabled), [href], input:not(:disabled), [tabindex="0"]',
            ),
          ];
          if (controls.length) {
            event.preventDefault();
            const current = controls.indexOf(
              document.activeElement as HTMLElement,
            );
            controls[
              (current + (event.shiftKey ? -1 : 1) + controls.length) %
                controls.length
            ].focus();
          }
        }
        if (
          event.ctrlKey ||
          event.altKey ||
          event.metaKey ||
          (event.shiftKey && ["ArrowLeft", "ArrowRight"].includes(event.key))
        )
          return;
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          move(event.key === "ArrowLeft" ? -1 : 1);
        } else if (
          loaded &&
          ["+", "=", "-", "0", "r", "R"].includes(event.key)
        ) {
          event.preventDefault();
          if (event.key === "+" || event.key === "=")
            setZoom((value) => Math.min(4, value + 0.25));
          else if (event.key === "-")
            setZoom((value) => Math.max(1, value - 0.25));
          else if (event.key.toLowerCase() === "r")
            setRotation((value) => (value + 90) % 360);
          else {
            setZoom(1);
            setRotation(0);
          }
        }
      }}
    >
      <header className="attachment-viewer-head">
        <h2 id={`${id}-title`}>{attachment.name}</h2>
        <div
          className="attachment-viewer-navigation"
          role="group"
          aria-label="Navegação de fotos"
        >
          <button
            type="button"
            className="icon-button"
            aria-label="Foto anterior"
            aria-keyshortcuts="ArrowLeft"
            disabled={attachments.length < 2}
            onClick={() => move(-1)}
          >
            <ChevronLeft size={20} />
          </button>
          <span role="status">
            {index + 1} de {attachments.length}
          </span>
          <button
            type="button"
            className="icon-button"
            aria-label="Próxima foto"
            aria-keyshortcuts="ArrowRight"
            disabled={attachments.length < 2}
            onClick={() => move(1)}
          >
            <ChevronRight size={20} />
          </button>
          {allowFullScreen && (
            <button type="button" className="icon-button"
              aria-label={fullScreen ? "Sair da tela cheia" : "Tela cheia"}
              aria-pressed={fullScreen} onClick={() => setFullScreen((value) => !value)}>
              {fullScreen ? <Minimize2 size={20} /> : <Maximize2 size={20} />}
            </button>
          )}
          <button
            type="button"
            ref={closeButton}
            className="icon-button"
            aria-label="Fechar visualizador"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>
      </header>
      <div
        className="attachment-viewer-tools"
        role="group"
        aria-label="Ajustes da imagem"
      >
        <button
          type="button"
          className="icon-button"
          aria-label="Diminuir zoom"
          disabled={!loaded || zoom <= 1}
          onClick={() => setZoom((value) => Math.max(1, value - 0.25))}
        >
          <ZoomOut size={19} />
        </button>
        <output aria-live="polite" aria-label="Zoom">
          {Math.round(zoom * 100)}%
        </output>
        <button
          type="button"
          className="icon-button"
          aria-label="Aumentar zoom"
          disabled={!loaded || zoom >= 4}
          onClick={() => setZoom((value) => Math.min(4, value + 0.25))}
        >
          <ZoomIn size={19} />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Girar 90 graus"
          disabled={!loaded}
          onClick={() => setRotation((value) => (value + 90) % 360)}
        >
          <RotateCw size={19} />
        </button>
        <output
          className="attachment-viewer-angle"
          aria-live="polite"
          aria-label="Rotação"
        >
          {rotation}°
        </output>
        <button
          type="button"
          className="icon-button"
          aria-label="Ajustar à janela"
          disabled={!loaded}
          onClick={() => {
            setZoom(1);
            setRotation(0);
          }}
        >
          <Scan size={19} />
        </button>
      </div>
      <PhotoView
        key={`${attachment.id}-${attachment.url}`}
        attachment={attachment}
        zoom={zoom}
        onZoom={(change) => setZoom((value) => Math.max(1, Math.min(4, value + change)))}
        rotation={rotation}
        onLoaded={(value) => setLoadedId(value ? selectedId : null)}
        caption={
          <footer className="attachment-viewer-caption">
            <p id={`${id}-caption`}>
              {attachment.description || "Sem descrição."}
            </p>
            <small>
              {attachment.uploaded_by} · {dateTime(attachment.uploaded_at)}
            </small>
            <small id={`${id}-keys`}>
              ← → anterior/próxima · roda do mouse ou + − zoom · R girar · 0 ajustar · Esc fechar
            </small>
          </footer>
        }
      />
    </dialog>,
    document.body,
  );
}
