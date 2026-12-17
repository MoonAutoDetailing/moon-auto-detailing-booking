// Security S3: pure booking-slot rules shared by get-availability and the server-side check.
// Jan 2027: Mon 4, Tue 5, Sat 9. New York is UTC-5, so 8 AM = 13:00Z and 6 PM = 23:00Z.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isValidDayString,
  businessDayOf,
  calendarEventToRange,
  checkSlotCalendarRules,
  passesFragmentRule,
  passesTravelGate,
  normalizeBlocksToBusinessHours,
  findPrevJob,
  findNextJob,
  MAX_HORIZON_DAYS
} from "../api/_bookingRules.js";
import { getDayStartUtcForBusinessTZ, getBusinessUtcHours } from "../api/_businessRules.js";

const NOW = new Date("2027-01-04T12:00:00Z");
const d = (s) => new Date(s);
const weekday = { allowed: true, override: null, timeRangeFilter: null };
const rules = (start, end, eligibility = weekday) =>
  checkSlotCalendarRules({ start: d(start), end: d(end), eligibility, now: NOW });

test("day strings must be real dates", () => {
  assert.equal(isValidDayString("2027-01-05"), true);
  assert.equal(isValidDayString("2026-13-45"), false);
  assert.equal(isValidDayString("2027-02-30"), false);
  assert.equal(isValidDayString(undefined), false);
  assert.equal(isValidDayString("2027-1-5"), false);
});

test("business day is the New York date, not the UTC date", () => {
  assert.equal(businessDayOf(d("2027-01-06T02:00:00Z")), "2027-01-05"); // 9 PM Tue in NY
  assert.equal(businessDayOf(d("2027-01-05T13:00:00-05:00")), "2027-01-05");
});

test("a normal weekday slot inside hours passes", () => {
  assert.deepEqual(rules("2027-01-05T14:00:00Z", "2027-01-05T16:00:00Z"), { ok: true, dayStr: "2027-01-05" });
});

test("past, too-far-ahead and before-open / after-close slots are refused", () => {
  assert.equal(rules("2027-01-04T11:00:00Z", "2027-01-04T13:00:00Z").ok, false); // already passed
  const far = new Date(NOW.getTime() + (MAX_HORIZON_DAYS + 2) * 86400000);
  far.setUTCHours(14, 0, 0, 0);
  assert.equal(rules(far.toISOString(), new Date(far.getTime() + 3600000).toISOString()).ok, false);
  assert.equal(rules("2027-01-05T12:00:00Z", "2027-01-05T14:00:00Z").ok, false); // 7 AM start
  assert.equal(rules("2027-01-05T22:00:00Z", "2027-01-05T23:30:00Z").ok, false); // ends 6:30 PM
  assert.equal(rules("2027-01-05T08:00:00Z", "2027-01-05T03:00:00Z").ok, false); // end before start
});

test("closed days and blocked days are refused; an opened weekend window is honoured", () => {
  assert.equal(rules("2027-01-09T15:00:00Z", "2027-01-09T16:00:00Z", { allowed: false }).ok, false);
  const open = { allowed: true, timeRangeFilter: { mode: "open", start_time: "09:00", end_time: "13:00" } };
  assert.equal(rules("2027-01-09T14:00:00Z", "2027-01-09T16:00:00Z", open).ok, true);  // 9-11 AM
  assert.equal(rules("2027-01-09T17:00:00Z", "2027-01-09T19:00:00Z", open).ok, false); // 12-2 PM spills out
  const blocked = { allowed: true, timeRangeFilter: { mode: "blocked", start_time: "12:00", end_time: "14:00" } };
  assert.equal(rules("2027-01-05T16:00:00Z", "2027-01-05T18:00:00Z", blocked).ok, false); // 11-1 overlaps
  assert.equal(rules("2027-01-05T13:00:00Z", "2027-01-05T15:00:00Z", blocked).ok, true);
});

test("calendar events: offsets are real instants, all-day events cover business hours of every day", () => {
  const timed = calendarEventToRange({ start: { dateTime: "2027-01-05T10:00:00-05:00" }, end: { dateTime: "2027-01-05T12:00:00-05:00" } });
  assert.equal(timed.start.toISOString(), "2027-01-05T15:00:00.000Z");
  const allDay = calendarEventToRange({ start: { date: "2027-01-05" }, end: { date: "2027-01-06" } });
  assert.equal(allDay.start.toISOString(), "2027-01-05T13:00:00.000Z");
  assert.equal(allDay.end.toISOString(), "2027-01-05T23:00:00.000Z");
  const multi = calendarEventToRange({ start: { date: "2027-01-04" }, end: { date: "2027-01-07" } });
  assert.equal(multi.start.toISOString(), "2027-01-04T13:00:00.000Z");
  assert.equal(multi.end.toISOString(), "2027-01-06T23:00:00.000Z");
  assert.equal(calendarEventToRange({ status: "cancelled", start: { date: "2027-01-05" }, end: { date: "2027-01-06" } }), null);
});

const DAY = "2027-01-05";
const dayDate = getDayStartUtcForBusinessTZ(DAY);
const { openUtcHour, closeUtcHour } = getBusinessUtcHours(DAY);
const blocks = (list) => normalizeBlocksToBusinessHours(new Date(dayDate), list, openUtcHour, closeUtcHour);

test("120-minute rule: a job may not strand a short gap before the next block", () => {
  const b = blocks([{ start: "2027-01-05T18:00:00Z", end: "2027-01-05T20:00:00Z" }]); // 1-3 PM
  // 8-11 AM leaves 2h before 1 PM: fine. 9-11:30 leaves 90 min: refused. Ending right at the block: fine.
  assert.equal(passesFragmentRule(d("2027-01-05T13:00:00Z"), 180, b, new Date(dayDate), openUtcHour, closeUtcHour), true);
  assert.equal(passesFragmentRule(d("2027-01-05T14:00:00Z"), 150, b, new Date(dayDate), openUtcHour, closeUtcHour), false);
  assert.equal(passesFragmentRule(d("2027-01-05T15:00:00Z"), 180, b, new Date(dayDate), openUtcHour, closeUtcHour), true);
  // Gap to closing time is always fine.
  assert.equal(passesFragmentRule(d("2027-01-05T20:30:00Z"), 60, b, new Date(dayDate), openUtcHour, closeUtcHour), true);
});

test("travel gate: drive in from the previous job and on to the next", () => {
  const start = d("2027-01-05T13:20:00Z");
  const end = d("2027-01-05T15:20:00Z");
  // First job of the day: not held to leaving base at opening (8:00 AM is offered on empty days).
  assert.equal(passesTravelGate({ start: d("2027-01-05T13:00:00Z"), end, prevEnd: null, minsIn: 30 }), true);
  assert.equal(passesTravelGate({ start, end, prevEnd: d("2027-01-05T13:00:00Z"), minsIn: 20 }), true);
  assert.equal(passesTravelGate({ start, end, prevEnd: d("2027-01-05T13:00:00Z"), minsIn: 25 }), false);
  assert.equal(passesTravelGate({ start, end, prevEnd: null, minsIn: 10, nextStart: d("2027-01-05T15:40:00Z"), minsOut: 20 }), true);
  assert.equal(passesTravelGate({ start, end, prevEnd: null, minsIn: 10, nextStart: d("2027-01-05T15:40:00Z"), minsOut: 30 }), false);
});

test("previous and next job lookups", () => {
  const jobs = [
    { scheduled_start: "2027-01-05T13:00:00Z", scheduled_end: "2027-01-05T14:00:00Z" },
    { scheduled_start: "2027-01-05T18:00:00Z", scheduled_end: "2027-01-05T19:00:00Z" },
  ];
  assert.equal(findPrevJob(jobs, d("2027-01-05T15:00:00Z")), jobs[0]);
  assert.equal(findPrevJob(jobs, d("2027-01-05T13:30:00Z")), null);
  assert.equal(findNextJob(jobs, d("2027-01-05T16:00:00Z")), jobs[1]);
  assert.equal(findNextJob(jobs, d("2027-01-05T18:30:00Z")), null);
});
