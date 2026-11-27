import { useEffect, useRef } from "react";
import "./sparks.css";

type Spark = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  w: number;
  h: number;
  color: string;
};

const PALETTES: Record<string, string[]> = {
  travel: ["#ffd7a0", "#ee962c", "#ffb15a", "#fff0d0", "#ffffff"],
  visit: ["#b8ffe0", "#3dd6a2", "#7ef0c8", "#e8fff6", "#ffffff"],
  done: ["#fff4d0", "#ffd27a", "#ff9f3c", "#ffe8a3", "#ff6a1a"],
};

function spawn(ox: number, oy: number, count: number, colors: string[]): Spark[] {
  const out: Spark[] = [];
  for (let i = 0; i < count; i++) {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.6;
    const speed = 1.8 + Math.random() * 4.8;
    out.push({
      x: ox + (Math.random() - 0.5) * 14,
      y: oy + (Math.random() - 0.5) * 8,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 0.8,
      life: 1,
      max: 0.55 + Math.random() * 0.55,
      w: 1 + Math.random() * 2,
      h: 3 + Math.random() * 7,
      color: colors[(Math.random() * colors.length) | 0],
    });
  }
  return out;
}

/** Light spark burst from a monitor card (travel / visit / done). */
export function CardSparks({
  token,
  kind,
  jobId,
}: {
  token: number;
  kind: "travel" | "visit" | "done";
  jobId?: number;
}) {
  const anchor = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const wall = anchor.current?.closest(".monitor-cols") as HTMLElement | null;
    if (!wall) return;
    const origin =
      (jobId
        ? wall.querySelector(`[data-job-id="${jobId}"]`)
        : null) ||
      anchor.current?.closest(".monitor-card, header.monitor-tech");
    if (!origin) return;

    const canvas = document.createElement("canvas");
    canvas.className = "monitor-sparks";
    canvas.setAttribute("aria-hidden", "true");
    wall.appendChild(canvas);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      canvas.remove();
      return;
    }

    const size = { w: 0, h: 0 };
    const fit = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      size.w = wall.clientWidth;
      size.h = wall.clientHeight;
      canvas.width = Math.max(1, Math.floor(size.w * dpr));
      canvas.height = Math.max(1, Math.floor(size.h * dpr));
      canvas.style.width = `${size.w}px`;
      canvas.style.height = `${size.h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    fit();
    const or = origin.getBoundingClientRect();
    const wr = wall.getBoundingClientRect();
    const ox = or.left - wr.left + or.width * 0.5;
    const oy = or.top - wr.top + or.height * 0.45;
    const colors = PALETTES[kind] || PALETTES.done;
    let sparks = spawn(ox, oy, kind === "done" ? 28 : 18, colors);
    let alive = true;
    let last = performance.now();
    let frame = 0;
    const onResize = () => fit();
    window.addEventListener("resize", onResize);

    const tick = (now: number) => {
      if (!alive) return;
      const dt = Math.min(0.033, (now - last) / 1000);
      last = now;
      ctx.clearRect(0, 0, size.w, size.h);
      sparks = sparks.filter((s) => s.life > 0);
      for (const s of sparks) {
        s.vy += 16 * dt;
        s.vx *= 1 - 0.4 * dt;
        s.x += s.vx * 58 * dt;
        s.y += s.vy * 58 * dt;
        s.life -= dt / s.max;
        const a = Math.max(0, s.life);
        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.rotate(Math.atan2(s.vy, s.vx));
        ctx.globalAlpha = a;
        ctx.fillStyle = s.color;
        ctx.shadowColor = s.color;
        ctx.shadowBlur = 5;
        ctx.fillRect(-s.h * 0.15, -s.w * 0.5, s.h, s.w);
        ctx.restore();
      }
      if (sparks.length) frame = requestAnimationFrame(tick);
      else canvas.remove();
    };
    frame = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
      canvas.remove();
    };
  }, [token, kind, jobId]);

  return <span ref={anchor} className="monitor-sparks-anchor" aria-hidden="true" />;
}
