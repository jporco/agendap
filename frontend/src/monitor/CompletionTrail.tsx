import { useEffect, useRef } from "react";
import "./sparks.css";

/** Glowing bead runs from job card → column edge → tech header. */
export function CompletionTrail({
  token,
  jobId,
}: {
  token: number;
  jobId: number;
}) {
  const anchor = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const col = anchor.current?.closest(".monitor-col") as HTMLElement | null;
    const wall = anchor.current?.closest(".monitor-cols") as HTMLElement | null;
    if (!col || !wall) return;
    const card = col.querySelector(`[data-job-id="${jobId}"]`) as HTMLElement | null;
    const header = col.querySelector("header.monitor-tech") as HTMLElement | null;
    if (!card || !header) return;

    const canvas = document.createElement("canvas");
    canvas.className = "monitor-sparks monitor-trail";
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

    const wr = wall.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    const hr = header.getBoundingClientRect();
    const colR = col.getBoundingClientRect();
    const start = {
      x: cr.left - wr.left + cr.width * 0.5,
      y: cr.top - wr.top + cr.height * 0.5,
    };
    const edgeX = colR.right - wr.left - 3;
    const corner = { x: edgeX, y: start.y };
    const top = { x: edgeX, y: hr.top - wr.top + hr.height * 0.55 };
    const end = {
      x: hr.left - wr.left + hr.width * 0.5,
      y: hr.top - wr.top + hr.height * 0.55,
    };
    const points = [start, corner, top, end];
    const seg: number[] = [];
    let total = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const d = Math.hypot(
        points[i + 1].x - points[i].x,
        points[i + 1].y - points[i].y,
      );
      seg.push(d);
      total += d;
    }

    let alive = true;
    let t0 = performance.now();
    let frame = 0;
    const duration = 900;
    const onResize = () => fit();
    window.addEventListener("resize", onResize);

    const at = (u: number) => {
      let dist = u * total;
      for (let i = 0; i < seg.length; i++) {
        if (dist <= seg[i] || i === seg.length - 1) {
          const p = Math.min(1, dist / (seg[i] || 1));
          return {
            x: points[i].x + (points[i + 1].x - points[i].x) * p,
            y: points[i].y + (points[i + 1].y - points[i].y) * p,
          };
        }
        dist -= seg[i];
      }
      return end;
    };

    const tick = (now: number) => {
      if (!alive) return;
      const u = Math.min(1, (now - t0) / duration);
      ctx.clearRect(0, 0, size.w, size.h);
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
      ctx.strokeStyle = `rgba(255, 180, 80, ${0.15 + 0.25 * (1 - u)})`;
      ctx.lineWidth = 2;
      ctx.stroke();
      const p = at(u);
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 10);
      g.addColorStop(0, "rgba(255,245,210,0.95)");
      g.addColorStop(0.4, "rgba(238,150,44,0.7)");
      g.addColorStop(1, "rgba(238,150,44,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 10, 0, Math.PI * 2);
      ctx.fill();
      if (u < 1) frame = requestAnimationFrame(tick);
      else canvas.remove();
    };
    frame = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
      canvas.remove();
    };
  }, [token, jobId]);

  return <span ref={anchor} className="monitor-sparks-anchor" aria-hidden="true" />;
}
