import assert from "node:assert/strict";
import { test } from "node:test";
import { BrowserNoticeCursor } from "../browserNotices.ts";

const note = (id: number, read = false) => ({ id, read });
const poll = (cursor: BrowserNoticeCursor, rows: ReturnType<typeof note>[]) => cursor.receive(cursor.beginRequest(), rows);

test("first snapshot is silent without marking history as read", () => {
  const cursor = new BrowserNoticeCursor(), history = [note(90), note(80)];
  assert.deepEqual(poll(cursor, history), []);
  assert.equal(history.every(row => !row.read), true);
  assert.deepEqual(poll(cursor, [note(91), ...history]), [note(91)]);
});

test("new login has a fresh silent baseline even for the same account", () => {
  const beforeLogout = new BrowserNoticeCursor();
  poll(beforeLogout, [note(1)]);
  assert.deepEqual(poll(beforeLogout, [note(2), note(1)]), [note(2)]);
  const afterLogin = new BrowserNoticeCursor();
  assert.deepEqual(poll(afterLogin, [note(5), note(4), note(3), note(2)]), []);
  assert.deepEqual(poll(afterLogin, [note(6), note(5)]), [note(6)]);
});

test("empty first snapshot still allows the first live notification", () => {
  const cursor = new BrowserNoticeCursor();
  assert.deepEqual(poll(cursor, []), []);
  assert.deepEqual(poll(cursor, [note(1)]), [note(1)]);
});

test("reappearing rows, empty snapshots and repeated polls do not replay", () => {
  const cursor = new BrowserNoticeCursor();
  poll(cursor, [note(100), note(99)]);
  assert.deepEqual(poll(cursor, []), []);
  assert.deepEqual(poll(cursor, [note(100), note(98)]), []);
  assert.deepEqual(poll(cursor, [note(101), note(100)]), [note(101)]);
  assert.deepEqual(poll(cursor, [note(101)]), []);
});

test("late responses cannot rewind the baseline or central history", () => {
  const cursor = new BrowserNoticeCursor();
  poll(cursor, [note(10)]);
  const slow = cursor.beginRequest(), fast = cursor.beginRequest();
  assert.deepEqual(cursor.receive(fast, [note(12), note(11)]), [note(11), note(12)]);
  assert.equal(cursor.receive(slow, [note(11)]), null);
  assert.deepEqual(poll(cursor, [note(12)]), []);
});

test("already-read notifications and duplicate IDs are not repeated", () => {
  const cursor = new BrowserNoticeCursor();
  poll(cursor, []);
  assert.deepEqual(poll(cursor, [note(3), note(2, true), note(3), note(1)]), [note(1), note(3)]);
  assert.deepEqual(poll(cursor, [note(2)]), []);
});

test("polls while alerts are disabled still establish the live cursor", () => {
  const cursor = new BrowserNoticeCursor();
  poll(cursor, [note(1)]);
  // The caller consumes this batch without displaying native alerts.
  poll(cursor, [note(3), note(2)]);
  assert.deepEqual(poll(cursor, [note(4), note(3), note(2)]), [note(4)]);
});
