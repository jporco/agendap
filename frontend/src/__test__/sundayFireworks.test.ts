import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fireworksBitmap, fireworksScale, sundayFireworksOn } from "../sundayFireworksOn.ts";

const sunday = "2026-10-18";
const atendimento = {
  starts_at: "2026-10-18T09:00:00",
  ends_at: "2026-10-18T10:30:00",
};
const reserva = {
  starts_at: "2026-10-18T14:00:00",
  ends_at: "2026-10-18T15:00:00",
};

assert.equal(sundayFireworksOn(sunday, []), true);
assert.equal(sundayFireworksOn(sunday, [atendimento]), false);
assert.equal(sundayFireworksOn(sunday, [reserva]), false);
assert.equal(sundayFireworksOn("2026-10-17", []), false);
assert.equal(sundayFireworksOn("2026-10-15", []), false);
assert.equal(
  sundayFireworksOn(sunday, [
    { starts_at: "2026-10-17T20:00:00", ends_at: "2026-10-17T21:00:00" },
  ]),
  true,
);

const box = fireworksBitmap(800, 500, 1);
assert.equal(box.width, 800);
assert.equal(box.height, 500);
assert.equal(box.scale, 1);
const sharp = fireworksBitmap(800, 500, 2);
assert.equal(sharp.width, 1600);
assert.equal(sharp.height, 1000);
assert.equal(fireworksBitmap(800, 500, 4).scale, 2);
assert.notEqual(box.width, Math.floor(800 * 0.9));
assert.ok(fireworksScale(900, 860) > 2);
assert.equal(fireworksScale(120, 400), 0.85);

function block(css: string, selector: string) {
  const start = css.indexOf(selector);
  assert.ok(start >= 0, selector);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  return css.slice(open + 1, close);
}

const css = readFileSync(new URL("../sundayFireworks.css", import.meta.url), "utf8");
const paint = block(css, ".sunday-fireworks {");
assert.match(paint, /width:\s*100%/);
assert.match(paint, /height:\s*100%/);
assert.match(paint, /inset:\s*0/);
assert.doesNotMatch(paint, /width:\s*auto/);
assert.doesNotMatch(css, /mask-image/);
assert.doesNotMatch(css, /prefers-reduced-motion/);
assert.doesNotMatch(css, /mix-blend-mode/);
const paintSource = readFileSync(new URL("../sundayFireworks.tsx", import.meta.url), "utf8");
assert.doesNotMatch(paintSource, /prefers-reduced-motion/);
assert.doesNotMatch(paintSource, /getBoundingClientRect/);
const board = readFileSync(new URL("../monitor/MonitorBoard.tsx", import.meta.url), "utf8");
assert.doesNotMatch(board, /sundayFireworksOn/);
assert.doesNotMatch(board, /SundayFireworks/);
assert.doesNotMatch(board, /is-sunday/);
const page = readFileSync(new URL("../monitor/MonitorPage.tsx", import.meta.url), "utf8");
assert.match(page, /monitorEmptyDay/);
assert.match(page, /Domingo/);
assert.ok(page.indexOf('empty === "holiday"') < page.indexOf('empty === "sunday"'));
const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
const quietAt = app.indexOf("<SundayQuiet");
assert.ok(quietAt > app.indexOf('if (view === "month")'));
assert.ok(quietAt > app.indexOf('if (view === "week")'));

const monitor = readFileSync(new URL("../monitor/monitor.css", import.meta.url), "utf8");
assert.doesNotMatch(monitor, /\.monitor-sunday\s*\{/);
assert.doesNotMatch(monitor, /\.monitor-cols\.is-sunday/);

console.log("sundayFireworks: ok");
