import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bookingAttendanceTotal,
  bookingEstimateDetail,
  bookingServiceNet,
  sumExtraAmounts,
} from "../bookingEstimate.ts";

test("sumExtraAmounts ignores empty and invalid", () => {
  assert.equal(sumExtraAmounts([]), 0);
  assert.equal(sumExtraAmounts([{ amount: "" }, { amount: "abc" }]), 0);
  assert.equal(
    sumExtraAmounts([{ amount: "50" }, { amount: "0" }, { amount: "12.5" }]),
    62.5,
  );
});

test("bookingServiceNet applies discount floor at zero", () => {
  assert.equal(bookingServiceNet(90, 0), 90);
  assert.equal(bookingServiceNet(90, 40), 50);
  assert.equal(bookingServiceNet(90, 100), 0);
  assert.equal(bookingServiceNet(Number.NaN, 10), 0);
});

test("bookingAttendanceTotal adds filled extras", () => {
  assert.equal(bookingAttendanceTotal(90, 0), 90);
  assert.equal(bookingAttendanceTotal(90, 50), 140);
  assert.equal(bookingAttendanceTotal(50, 50), 100);
});

test("bookingEstimateDetail distinguishes extras", () => {
  assert.equal(
    bookingEstimateDetail(0),
    "Somente o valor do serviço.",
  );
  assert.equal(
    bookingEstimateDetail(50),
    "Inclui serviço e valores extras.",
  );
});

console.log("bookingEstimate: ok");
