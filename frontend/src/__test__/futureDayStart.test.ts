import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FUTURE_DAY_BLOCK,
  FUTURE_DAY_CONFIRM,
  futureDayStartGate,
  isFutureDay,
} from "../futureDayStart.ts";

const saoPaulo = (isoLocal: string) =>
  Date.parse(isoLocal.includes("T") ? `${isoLocal}-03:00` : isoLocal);

test("future day uses America/Sao_Paulo calendar day", () => {
  const now = saoPaulo("2026-11-13T23:30:00");
  assert.equal(isFutureDay("2026-11-13T22:00:00-03:00", now), false);
  assert.equal(isFutureDay("2026-11-14T08:00:00-03:00", now), true);
  assert.equal(isFutureDay("2026-11-12T18:00:00-03:00", now), false);
});

test("gate blocks by default and warns when allowed", () => {
  const starts = "2026-11-14T09:00:00-03:00";
  const now = saoPaulo("2026-11-13T10:00:00");
  assert.equal(futureDayStartGate(starts, true, now), "block");
  assert.equal(futureDayStartGate(starts, false, now), "warn");
  assert.equal(futureDayStartGate("2026-11-13T09:00:00-03:00", true, now), "ok");
  assert.match(FUTURE_DAY_BLOCK, /dia seguinte/);
  assert.match(FUTURE_DAY_CONFIRM, /iniciar/);
});
