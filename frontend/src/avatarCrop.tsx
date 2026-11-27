import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ErrorBox } from "./components";
import "./avatarCrop.css";

const limit = (value: number) => Math.min(1, Math.max(0, value));

export function AvatarCrop({ file, onApply, onCancel }: {
  file: File;
  onApply: (jpeg: string) => void;
  onCancel: () => void;
}) {
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(1);
  const [position, setPosition] = useState({ x: .5, y: .5 });
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 20 * 1024 * 1024) {
      setError("Selecione uma foto JPEG, PNG ou WebP de até 20 MB.");
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      if (image.naturalWidth * image.naturalHeight > 50_000_000)
        setError("A imagem é grande demais. Selecione uma foto menor.");
      else setPhoto(image);
    };
    image.onerror = () => setError("Não foi possível abrir a foto.");
    image.src = url;
    return () => {
      image.onload = null;
      image.onerror = null;
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const side = photo ? Math.min(photo.naturalWidth, photo.naturalHeight) / zoom : 0;
  const travelX = photo ? photo.naturalWidth - side : 0;
  const travelY = photo ? photo.naturalHeight - side : 0;
  useLayoutEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context || !photo) return;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, 512, 512);
    context.drawImage(photo, travelX * position.x, travelY * position.y, side, side, 0, 0, 512, 512);
  }, [photo, side, travelX, travelY, position]);

  return (
    <section className="avatar-crop" aria-label="Enquadrar foto">
      <strong>Enquadrar foto</strong>
      {error ? <ErrorBox message={error} /> : photo ? (
        <>
          <canvas
            ref={canvas}
            width={512}
            height={512}
            role="img"
            aria-label="Prévia quadrada da foto"
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              drag.current = { x: event.clientX, y: event.clientY };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              const last = drag.current;
              if (!last) return;
              const unit = side / event.currentTarget.getBoundingClientRect().width;
              const dx = (event.clientX - last.x) * unit;
              const dy = (event.clientY - last.y) * unit;
              drag.current = { x: event.clientX, y: event.clientY };
              setPosition((current) => ({
                x: travelX > 0 ? limit(current.x - dx / travelX) : .5,
                y: travelY > 0 ? limit(current.y - dy / travelY) : .5,
              }));
            }}
            onLostPointerCapture={() => { drag.current = null; }}
          />
          <label>Zoom<input type="range" min="1" max="3" step=".01" value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))} /></label>
          <label>Horizontal<input type="range" min="0" max="1" step=".01" value={position.x} disabled={!travelX}
            onChange={(e) => setPosition({ ...position, x: Number(e.target.value) })} /></label>
          <label>Vertical<input type="range" min="0" max="1" step=".01" value={position.y} disabled={!travelY}
            onChange={(e) => setPosition({ ...position, y: Number(e.target.value) })} /></label>
        </>
      ) : <p role="status">Abrindo foto…</p>}
      <div className="row-actions">
        <button type="button" className="button secondary" onClick={onCancel}>Cancelar recorte</button>
        <button type="button" className="button primary" disabled={!photo || !!error}
          onClick={() => {
            const jpeg = canvas.current?.toDataURL("image/jpeg", .90);
            if (jpeg?.startsWith("data:image/jpeg;")) onApply(jpeg);
            else setError("Não foi possível gerar o recorte.");
          }}>Usar recorte</button>
      </div>
    </section>
  );
}
