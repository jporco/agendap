import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("monitor holiday chip sits under the date with overflow scroll", () => {
  const page = readFileSync(new URL("../MonitorPage.tsx", import.meta.url), "utf8");
  const chip = readFileSync(
    new URL("../MonitorHolidayChip.tsx", import.meta.url),
    "utf8",
  );
  const css = readFileSync(new URL("../fleet.css", import.meta.url), "utf8");
  assert.ok(page.includes("monitor-day-block"));
  assert.ok(page.includes("MonitorHolidayChip"));
  const block = page.indexOf('className="monitor-day-block"');
  assert.ok(block > 0);
  assert.ok(page.indexOf("<h1>", block) < page.indexOf("<MonitorHolidayChip", block));
  assert.ok(chip.includes("monitor-holiday-viewport"));
  assert.ok(css.includes("monitor-holiday-scroll"));
});
