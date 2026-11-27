import { useEffect, useRef, useState, type CSSProperties } from "react";

/** Date line stays put; long holiday names scroll like the Livres strip. */
export function MonitorHolidayChip({ name }: { name: string }) {
  const viewport = useRef<HTMLDivElement>(null);
  const segment = useRef<HTMLSpanElement>(null);
  const [metrics, setMetrics] = useState({ width: 0, overflow: false });
  const label = `Feriado · ${name}`;

  useEffect(() => {
    const box = viewport.current;
    const part = segment.current;
    if (!box || !part) return;
    const measure = () => {
      const width = part.scrollWidth;
      setMetrics((old) =>
        old.width === width && old.overflow === width > box.clientWidth + 1
          ? old
          : { width, overflow: width > box.clientWidth + 1 },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(part);
    return () => observer.disconnect();
  }, [label]);

  return (
    <p className="monitor-holiday-chip" title={name} role="status">
      <strong className="holiday-glow">Feriado</strong>
      <span className="monitor-holiday-sep"> · </span>
      <span
        className={`monitor-holiday-viewport${metrics.overflow ? " is-scrolling" : ""}`}
        ref={viewport}
      >
        <span
          className="monitor-holiday-track"
          style={
            {
              "--holiday-distance": `${metrics.width + 24}px`,
              "--holiday-seconds": `${Math.max(10, (metrics.width + 24) / 24)}s`,
            } as CSSProperties
          }
        >
          {[false, ...(metrics.overflow ? [true] : [])].map((dup, i) => (
            <span
              key={i}
              className="monitor-holiday-name"
              ref={i === 0 ? segment : undefined}
              aria-hidden={dup || undefined}
            >
              {name}
            </span>
          ))}
        </span>
      </span>
    </p>
  );
}
