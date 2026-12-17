import { test } from "node:test";
import assert from "node:assert/strict";
import {
  OPEN_HOUR, CLOSE_HOUR, ALLOWED_WEEKDAYS, BUSINESS_TZ,
  getBusinessUtcHours, getDayStartUtcForBusinessTZ, travelFeeTier, travelFeeFromMinutes
} from "../api/_businessRules.js";

test("business hours are 8am–6pm New York, Monday–Friday", () => {
  assert.equal(BUSINESS_TZ, "America/New_York");
  assert.equal(OPEN_HOUR, 8);
  assert.equal(CLOSE_HOUR, 18);
  assert.deepEqual(ALLOWED_WEEKDAYS, [1, 2, 3, 4, 5]);
});

test("opening hours convert to UTC across daylight saving", () => {
  // Winter (EST, UTC-5): 8am = 13:00 UTC, 6pm = 23:00 UTC
  assert.deepEqual(getBusinessUtcHours("2026-12-21"), { openUtcHour: 13, closeUtcHour: 23, offsetHours: 5 });
  // Summer (EDT, UTC-4): 8am = 12:00 UTC, 6pm = 22:00 UTC
  assert.deepEqual(getBusinessUtcHours("2026-07-15"), { openUtcHour: 12, closeUtcHour: 22, offsetHours: 4 });
  // DST change days
  assert.equal(getBusinessUtcHours("2026-03-08").offsetHours, 4);
  assert.equal(getBusinessUtcHours("2026-11-01").offsetHours, 5);
});

test("business-day start is New York midnight", () => {
  assert.equal(getDayStartUtcForBusinessTZ("2026-12-21").toISOString(), "2026-12-21T05:00:00.000Z");
  assert.equal(getDayStartUtcForBusinessTZ("2026-07-15").toISOString(), "2026-07-15T04:00:00.000Z");
});

test("travel fee tiers", () => {
  const cases = [[0, 0], [30, 0], [30.1, 30], [40, 30], [41, 40], [50, 40], [51, 50], [60, 50], [61, 50]];
  for (const [min, fee] of cases) assert.equal(travelFeeFromMinutes(min), fee, `${min} min`);
  assert.equal(travelFeeTier(60).allowed, true);
  assert.equal(travelFeeTier(60).warning, true);
  assert.equal(travelFeeTier(61).allowed, false); // outside the service radius
  assert.equal(travelFeeTier(NaN).allowed, false);
  assert.equal(travelFeeFromMinutes(NaN), 0);
});
