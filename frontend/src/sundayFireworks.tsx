import { useEffect, useRef } from "react";
import { Empty } from "./components";
import {
  fireworksBitmap,
  fireworksScale,
  sundayFireworksOn,
  type DaySpan,
} from "./sundayFireworksOn.ts";
import "./sundayFireworks.css";

export { sundayFireworksOn };

const DARK = ["#9ec4ff", "#70a8ff", "#ffb067", "#ff963f", "#f6e2a8"];
const LIGHT = ["#145ed7", "#3d78e0", "#ee791c", "#d26512", "#b8892e"];

type Bit = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
  r: number;
};
type Shell = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  bits: Bit[] | null;
  boom: number;
};

function burst(shell: Shell, gold: string, unit: number, wide: boolean) {
  const bits: Bit[] = [{
    x: shell.x, y: shell.y, vx: 0, vy: 0,
    life: wide ? 0.5 : 0.45, color: gold, r: (wide ? 3.2 : 2.4) * unit,
  }];
  for (const ring of wide ? [1, 0.55] : [1]) {
    const count = Math.round((wide ? 16 : 18) * (ring === 1 ? 1 : 0.65));
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * (wide ? 0.12 : 0.2);
      const speed = ((wide ? 1.65 : 0.7) + Math.random() * (wide ? 0.85 : 1.35)) * unit * ring;
      bits.push({
        x: shell.x, y: shell.y, life: 1,
        vx: Math.cos(angle) * speed * (wide ? 1.16 : 1),
        vy: Math.sin(angle) * speed * (wide ? 0.92 : 1),
        color: i % (wide ? 3 : 5) === 0 ? gold : shell.color,
        r: (wide ? 1.7 + Math.random() * 1.15 : 1.5 + Math.random() * 1.1) * unit,
      });
    }
  }
  shell.bits = bits;
}
export function SundayFireworks() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let alive = true;
    let frame = 0;
    let cool = 0;
    const shells: Shell[] = [];
    const measure = () => {
      const parent = canvas.parentElement;
      const w = parent?.clientWidth ?? 0;
      const h = parent?.clientHeight ?? 0;
      if (w < 8 || h < 8) return null;
      const bitmap = fireworksBitmap(w, h, window.devicePixelRatio || 1);
      if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
      }
      ctx.setTransform(bitmap.scale, 0, 0, bitmap.scale, 0, 0);
      return { w, h };
    };
    const fit = () => {
      measure();
    };
    fit();
    const observer = new ResizeObserver(fit);
    if (canvas.parentElement) observer.observe(canvas.parentElement);
    const tick = () => {
      if (!alive) return;
      frame = requestAnimationFrame(tick);
      const size = measure();
      if (!size) return;
      const { w, h } = size;
      const wide = !!canvas.closest(".sunday-quiet");
      const unit = fireworksScale(w, h) * (wide ? 1.2 : 1);
      const dark = document.documentElement.dataset.theme === "dark";
      const colors = dark ? DARK : LIGHT;
      const alpha = 1;
      const gold = dark ? "#fff1c9" : "#b8892e";
      const edge = (x: number, y: number) => {
        const reach = Math.max(Math.abs(x - w / 2) / (w * 0.5), Math.abs(y - h * 0.46) / (h * 0.5));
        if (reach >= 1) return 0;
        return reach < 0.62 ? 1 : 1 - (reach - 0.62) / 0.38;
      };
      ctx.clearRect(0, 0, w, h);
      ctx.lineCap = "round";
      ctx.shadowBlur = 0;
      cool -= 1;
      if (cool <= 0 && shells.length < 3) {
        shells.push({
          x: w * (wide ? 0.14 + Math.random() * 0.72 : 0.38 + Math.random() * 0.24),
          y: h * (wide ? 0.6 + Math.random() * 0.22 : 0.72 + Math.random() * 0.12),
          vx: (Math.random() - 0.5) * (wide ? 0.7 : 0.35) * unit,
          vy: -((wide ? 1.25 : 1.7) + Math.random() * (wide ? 1.15 : 0.9)) * unit,
          color: colors[Math.floor(Math.random() * colors.length)]!,
          bits: null,
          boom: h * (wide ? 0.14 + Math.random() * 0.48 : 0.28 + Math.random() * 0.22),
        });
        cool = (wide ? 14 : 28) + Math.random() * (wide ? 20 : 36);
      }
      for (let i = shells.length - 1; i >= 0; i--) {
        const shell = shells[i]!;
        if (!shell.bits) {
          shell.x += shell.vx;
          shell.y += shell.vy;
          shell.vy += 0.014 * unit;
          ctx.globalAlpha = alpha * edge(shell.x, shell.y);
          ctx.strokeStyle = shell.color;
          ctx.lineWidth = (wide ? 2.3 : 1.7) * unit;
          ctx.beginPath();
          ctx.moveTo(shell.x, shell.y);
          ctx.lineTo(shell.x - shell.vx * (wide ? 9 : 7), shell.y - shell.vy * (wide ? 9 : 7));
          ctx.stroke();
          if (shell.y <= shell.boom || shell.vy > -0.15 * unit) burst(shell, gold, unit, wide);
          continue;
        }
        let left = 0;
        for (const bit of shell.bits) {
          if (bit.life <= 0) continue;
          left += 1;
          bit.x += bit.vx;
          bit.y += bit.vy;
          bit.vy += (wide ? 0.011 : 0.016) * unit;
          bit.vx *= wide ? 0.99 : 0.985;
          bit.life -= wide ? 0.008 : 0.012;
          ctx.fillStyle = bit.color;
          ctx.shadowBlur = 0;
          const shown = Math.max(0, bit.life) * alpha * edge(bit.x, bit.y);
          if (wide) {
            ctx.globalAlpha = shown * 0.16;
            ctx.beginPath();
            ctx.arc(bit.x, bit.y, bit.r * 1.8, 0, Math.PI * 2);
            ctx.fill();
          } else if (dark) {
            ctx.shadowColor = bit.color;
            ctx.shadowBlur = 10 * unit;
          }
          ctx.globalAlpha = shown;
          ctx.beginPath();
          ctx.arc(bit.x, bit.y, bit.r, 0, Math.PI * 2);
          ctx.fill();
        }
        if (!left) shells.splice(i, 1);
      }
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
    };
    const onVis = () => {
      if (!document.hidden && alive) {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(tick);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    frame = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
  return <canvas ref={ref} className="sunday-fireworks" aria-hidden="true" />;
}

const TITLE = "Sem expediente neste dia";

export function SundayQuiet({
  date,
  items,
}: {
  date: string;
  items: DaySpan[];
}) {
  if (!sundayFireworksOn(date, items)) return <Empty title={TITLE} />;
  return (
    <div className="sunday-quiet">
      <SundayFireworks />
      <Empty title={TITLE} />
    </div>
  );
}
