import assert from "node:assert/strict";
import { test } from "node:test";
import { checkClientHours, clientHoursWarning } from "../clientHoursWarning.ts";
import type { BusinessHours } from "../types.ts";

const row = (open: string, close: string, on_call = false) => ({ open, close, on_call });
const client = (business_hours: BusinessHours, business_on_call_days: number[] = []) => ({
  business_hours_enabled: true, business_hours, business_on_call_days,
});
const monday = client({ "0": [row("08:00", "12:00"), row("13:00", "18:00")] });
const check = (start: string, end: string, customer = monday) =>
  checkClientHours(customer, new Date(start), new Date(end));

test("open interval and closing endpoint are accepted", () => {
  assert.equal(check("2026-11-02T08:00:00-03:00", "2026-11-02T12:00:00-03:00").status, "inside");
});
test("outside start is distinct from crossing lunch or closing", () => {
  assert.equal(check("2026-11-02T07:00:00-03:00", "2026-11-02T09:00:00-03:00").outsideStart, true);
  for (const [a, b] of [["11:30", "13:30"], ["17:30", "18:30"]]) {
    const result = check(`2026-11-02T${a}:00-03:00`, `2026-11-02T${b}:00-03:00`);
    assert.equal(result.status, "outside");
    assert.equal(result.outsideStart, false);
  }
});
test("closed weekday and explicit empty schedule are outside", () => {
  assert.equal(check("2026-11-03T09:00:00-03:00", "2026-11-03T10:00:00-03:00").status, "outside");
  assert.equal(check("2026-11-02T09:00:00-03:00", "2026-11-02T10:00:00-03:00", client({})).status, "outside");
});
test("disabled or absent client configuration does not invent an opening", () => {
  const start = new Date("2026-11-02T09:00:00-03:00"), end = new Date(+start + 3600000);
  assert.equal(clientHoursWarning(undefined, start, end), "");
  assert.equal(checkClientHours({ business_hours_enabled: false }, start, end).status, "disabled");
  assert.equal(checkClientHours({ business_hours_enabled: true }, start, end).status, "unknown");
});
test("overnight periods include previous day, Sunday and year rollover", () => {
  const hours = client({ "0": [row("22:00", "02:00")], "6": [row("22:00", "02:00")], "3": [row("22:00", "02:00")] });
  for (const [a, b] of [
    ["2026-11-03T00:30:00-03:00", "2026-11-03T02:00:00-03:00"],
    ["2026-11-02T00:30:00-03:00", "2026-11-02T02:00:00-03:00"],
    ["2026-12-31T23:30:00-03:00", "2027-01-01T01:00:00-03:00"],
  ]) assert.equal(check(a, b, hours).status, "inside");
  assert.equal(check("2026-11-03T01:30:00-03:00", "2026-11-03T02:01:00-03:00", hours).status, "outside");
});
test("24:00 closing, adjacent periods and multi-day coverage", () => {
  const hours = client({ "0": [row("00:00", "12:00"), row("12:00", "24:00")], "1": [row("00:00", "24:00")] });
  assert.equal(check("2026-11-02T01:00:00-03:00", "2026-11-04T00:00:00-03:00", hours).status, "inside");
});
test("modern and legacy on-call never suppress confirmation", () => {
  const lo = "2026-11-02T09:00:00-03:00", hi = "2026-11-02T10:00:00-03:00";
  for (const hours of [client({}, [0]), client({ "0": [row("08:00", "12:00", true)] })]) {
    assert.equal(check(lo, hi, hours).status, "outside");
    assert.equal(check(lo, hi, hours).onCall, true);
    assert.match(clientHoursWarning(hours, new Date(lo), new Date(hi)), /plantão/);
  }
  assert.equal(check(lo, hi, { ...monday, business_on_call_days: [0] }).status, "inside");
});
test("UTC timestamp is checked in the operation timezone", () => {
  assert.equal(check("2026-11-02T11:00:00Z", "2026-11-02T15:00:00Z").status, "inside");
  assert.equal(check("2026-11-02T10:59:59Z", "2026-11-02T12:00:00Z").status, "outside");
});
test("invalid dates, reversed and empty interval cannot be confirmed", () => {
  for (const [a, b] of [["invalid", "2026-11-02"], ["2026-11-03", "2026-11-02"], ["2026-11-02", "2026-11-02"]])
    assert.throws(() => check(a, b), /início e término válidos/);
});
test("malformed schedules are unknown rather than reported open or closed", () => {
  for (const hours of [{ "7": [] }, { "0": [row("08:00", "08:00")] }, { "0": [row("24:00", "12:00")] }, { "0": [row("08:00", "25:00")] }])
    assert.equal(check("2026-11-02T09:00:00Z", "2026-11-02T10:00:00Z", client(hours)).status, "unknown");
});
test("warning distinguishes start, interval and unavailable data", () => {
  const message = (a: string, b: string) => clientHoursWarning(monday, new Date(a), new Date(b));
  assert.match(message("2026-11-02T07:00:00-03:00", "2026-11-02T08:00:00-03:00"), /início/);
  assert.match(message("2026-11-02T11:30:00-03:00", "2026-11-02T12:30:00-03:00"), /Parte do atendimento/);
  assert.equal(message("2026-11-02T09:00:00-03:00", "2026-11-02T10:00:00-03:00"), "");
});
