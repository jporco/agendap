import { useRef, useState } from "react";
import { ImagePlus } from "lucide-react";
import "./photoDrop.css";

export const photoAccept = "image/jpeg,image/png,image/webp";
export function photoSelectionError(files: File[]) {
  if (
    files.some((file) =>
      file.type
        ? !photoAccept.split(",").includes(file.type)
        : !/\.(jpe?g|png|webp)$/i.test(file.name),
    )
  )
    return "Aceitas somente fotos JPEG, PNG e WebP.";
  if (files.some((file) => file.size > 10 * 1024 * 1024))
    return "Selecione fotos de até 10 MB cada.";
  return "";
}

/** Accept actual files/clipboard images; never fetch foreign pages or blob URLs on the server. */
export function PhotoDrop({
  onFiles,
  onError,
  busy = false,
  label = "Adicionar fotos",
}: {
  onFiles: (files: File[]) => void;
  onError: (message: string) => void;
  busy?: boolean;
  label?: string;
}) {
  const [dragging, setDragging] = useState(false),
    input = useRef<HTMLInputElement>(null);
  function accept(files: File[]) {
    if (busy) return;
    const error = photoSelectionError(files);
    onError(error);
    if (!error && files.length) onFiles(files);
  }
  function transfer(data: DataTransfer) {
    const files = Array.from(data.files);
    if (!files.length)
      for (const item of Array.from(data.items || [])) {
        if (item.kind === "file") {
          const file = item.getAsFile();
          if (file) files.push(file);
        }
      }
    if (files.length) {
      accept(files);
      return;
    }
    // Some browsers export a dragged image as embedded data, rather than a File.
    const html = data.getData("text/html");
    if (html.length < 14 * 1024 * 1024) {
      const match = html.match(
        /src\s*=\s*["'](data:image\/(?:jpeg|png|webp);base64,[a-zA-Z0-9+/=]+)["']/i,
      );
      if (match) {
        try {
          const [header, encoded] = match[1].split(","),
            type = header.slice(5, header.indexOf(";")),
            decoded = atob(encoded);
          if (decoded.length > 10 * 1024 * 1024) throw new Error();
          const bytes = Uint8Array.from(decoded, (letter) =>
            letter.charCodeAt(0),
          );
          accept([
            new File([bytes], `imagem-arrastada.${type.split("/")[1]}`, {
              type,
            }),
          ]);
          return;
        } catch {
          onError("Não foi possível abrir a imagem arrastada.");
          return;
        }
      }
    }
    onError(
      "O navegador de origem não disponibilizou o arquivo. Copie a imagem e cole nesta área (Ctrl+V), ou selecione o arquivo salvo.",
    );
  }
  return (
    <div
      className={`photo-drop${dragging ? " is-dragging" : ""}${busy ? " disabled" : ""}`}
      tabIndex={busy ? -1 : 0}
      role="group"
      aria-label="Adicionar imagens por seleção, arraste ou colagem"
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) setDragging(true);
      }}
      onDragLeave={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setDragging(false);
        if (!busy) transfer(event.dataTransfer);
      }}
      onPaste={(event) => {
        const files = Array.from(event.clipboardData.files);
        const images = files.length
          ? files
          : Array.from(event.clipboardData.items)
              .filter((item) => item.kind === "file")
              .map((item) => item.getAsFile())
              .filter((file): file is File => !!file);
        if (images.length) {
          event.preventDefault();
          event.stopPropagation();
          accept(images);
        }
      }}
      onKeyDown={(event) => {
        if (
          (event.key === "Enter" || event.key === " ") &&
          event.target === event.currentTarget
        ) {
          event.preventDefault();
          input.current?.click();
        }
      }}
    >
      <label className="upload-zone">
        <ImagePlus size={23} />
        <strong>{busy ? "Enviando…" : label}</strong>
        <span>Arraste imagens, selecione arquivos ou cole aqui com Ctrl+V</span>
        <small>JPEG, PNG e WebP · até 10 MB por foto</small>
        <input
          ref={input}
          type="file"
          multiple
          accept={photoAccept}
          disabled={busy}
          onChange={(event) => {
            accept(Array.from(event.target.files || []));
            event.target.value = "";
          }}
        />
      </label>
    </div>
  );
}
