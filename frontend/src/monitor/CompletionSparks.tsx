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

const COLORS = ["#fff4d0", "#ffd27a", "#ff9f3c", "#ffe8a3", "#ff6a1a", "#ffffff"];

function spawn(ox: number, oy: number, count: number): Spark[] {
  const out: Spark[] = [];
  for (let i = 0; i < count; i++) {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
    const speed = 2.2 + Math.random() * 5.5;
    out.push({
      x: ox + (Math.random() - 0.5) * 18,
      y: oy + (Math.random() - 0.5) * 6,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 1.2,
      life: 1,
      max: 0.7 + Math.random() * 0.7,
      w: 1.2 + Math.random() * 2.4,
      h: 4 + Math.random() * 9,
      color: COLORS[(Math.random() * COLORS.length) | 0],
    });
  }
  return out;
}

/** Metal-spark burst from tech header when an appointment is completed. */
export function CompletionSparks({ token }: { token: number }) {
  const anchor = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const header = anchor.current?.closest("header.monitor-tech");
    const wall = anchor.current?.closest(".monitor-cols") as HTMLElement | null;
    if (!header || !wall) return;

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
    const hr = header.getBoundingClientRect();
    const wr = wall.getBoundingClientRect();
    const ox = hr.left - wr.left + hr.width * 0.5;
    const oy = hr.top - wr.top + hr.height * 0.85;
    let sparks = [
      ...spawn(ox, oy, 22),
      ...spawn(ox - hr.width * 0.28, oy, 10),
      ...spawn(ox + hr.width * 0.28, oy, 10),
    ];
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
        s.vy += 18 * dt;
        s.vx *= 1 - 0.35 * dt;
        s.x += s.vx * 60 * dt;
        s.y += s.vy * 60 * dt;
        s.life -= dt / s.max;
        const a = Math.max(0, s.life);
        const ang = Math.atan2(s.vy, s.vx);
        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.rotate(ang);
        ctx.globalAlpha = a;
        ctx.fillStyle = s.color;
        ctx.shadowColor = s.color;
        ctx.shadowBlur = 6;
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
  }, [token]);

  return <span ref={anchor} className="monitor-sparks-anchor" aria-hidden="true" />;
}
