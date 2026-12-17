// Pure booking-slot rules shared by get-availability (what customers are shown) and the
// server-side checks that run when a booking is saved or moved (_validateBookingSlot.js).
// No database or Google calls here, so every rule can be unit tested.

import {
  BUSINESS_TZ,
  OPEN_HOUR,
  CLOSE_HOUR,
  getDayStartUtcForBusinessTZ,
  getBusinessUtcHours
} from "./_businessRules.js";

export const SLOT_MINUTES = 10;
export const MIN_BOOKABLE_GAP_MINUTES = 120;
// A customer can't book or move a job to a time that has already started.
export const MIN_LEAD_MINUTES = 0;
// How far ahead a slot can be booked. The booking page has no limit; this stops
// far-future junk requests. Admin manual bookings are not limited.
export const MAX_HORIZON_DAYS = 180;

const addMinutes = (d, m) => new Date(d.getTime() + m * 60000);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar date written YYYY-MM-DD (rejects 2026-13-45, 2026-02-30). */
export function isValidDayString(dayStr) {
  if (typeof dayStr !== "string" || !DAY_RE.test(dayStr)) return false;
  const d = new Date(`${dayStr}T12:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === dayStr;
}

/** Parse an ISO-ish timestamp to a Date, or null if it isn't one. */
export function parseInstant(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : null;
  if (typeof value !== "string" || value.trim() === "") return null;
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d : null;
}

/** The business-local calendar day (YYYY-MM-DD in New York) that `date` falls on. */
export function businessDayOf(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  return `${map.year}-${map.month}-${map.day}`;
}

/** Opening and closing instants of a business day. */
export function businessOpenClose(dayStr) {
  const dayStart = getDayStartUtcForBusinessTZ(dayStr);
  const { openUtcHour, closeUtcHour } = getBusinessUtcHours(dayStr);
  const open = new Date(dayStart);
  open.setUTCHours(openUtcHour, 0, 0, 0);
  const close = new Date(dayStart);
  close.setUTCHours(closeUtcHour, 0, 0, 0);
  return { dayStart, open, close };
}

function prevDayString(dayStr) {
  const d = new Date(`${dayStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Turn a Google Calendar event into a blocked { start, end } range, or null.
 * Timed events use their real instants (any offset). All-day events block business hours
 * on every day they cover; Google's end.date is exclusive.
 */
export function calendarEventToRange(e) {
  if (!e || e.status === "cancelled") return null;
  if (e.start?.dateTime && e.end?.dateTime) {
    const start = parseInstant(e.start.dateTime);
    const end = parseInstant(e.end.dateTime);
    if (!start || !end || end <= start) return null;
    return { start, end };
  }
  if (e.start?.date && e.end?.date && isValidDayString(e.start.date) && isValidDayString(e.end.date)) {
    const lastDay = e.end.date > e.start.date ? prevDayString(e.end.date) : e.start.date;
    return {
      start: businessOpenClose(e.start.date).open,
      end: businessOpenClose(lastDay).close
    };
  }
  return null;
}

export function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && aEnd > bStart;
}

function minutesFromHHMM(t) {
  const parts = String(t || "").trim().split(":");
  const h = parseInt(parts[0], 10) || 0;
  const m = parseInt(parts[1], 10) || 0;
  return h * 60 + m;
}

/**
 * Calendar-level rules for a slot (no other jobs considered): not in the past, not too far
 * ahead, open weekday or opened by an override, inside opening hours on one day, and inside
 * (or clear of) any time-range override. `eligibility` is getDateEligibility(dayStr) output.
 * Returns { ok: true } or { ok: false, message }.
 */
export function checkSlotCalendarRules({ start, end, eligibility, now = new Date() }) {
  if (!(start instanceof Date) || !(end instanceof Date) || !(end > start)) {
    return { ok: false, message: "That time isn't valid. Please pick a time on the calendar." };
  }
  if (start < addMinutes(now, MIN_LEAD_MINUTES)) {
    return { ok: false, message: "That time has already passed. Please pick a new time." };
  }
  if (start > addMinutes(now, MAX_HORIZON_DAYS * 1440)) {
    return { ok: false, message: `Bookings can be made up to ${MAX_HORIZON_DAYS} days ahead.` };
  }
  const dayStr = businessDayOf(start);
  if (!eligibility || !eligibility.allowed) {
    return { ok: false, message: "We're not booking appointments on that day. Please pick another day." };
  }
  const { dayStart, open, close } = businessOpenClose(dayStr);
  if (start < open || end > close) {
    return {
      ok: false,
      message: `Appointments run ${OPEN_HOUR}:00 AM to ${CLOSE_HOUR - 12}:00 PM, and the service must finish by ${CLOSE_HOUR - 12}:00 PM.`
    };
  }
  const f = eligibility.timeRangeFilter;
  if (f && f.start_time && f.end_time) {
    const winStart = addMinutes(dayStart, minutesFromHHMM(f.start_time));
    const winEnd = addMinutes(dayStart, minutesFromHHMM(f.end_time));
    if (f.mode === "blocked" && rangesOverlap(start, end, winStart, winEnd)) {
      return { ok: false, message: "That time isn't available. Please pick another time." };
    }
    if (f.mode === "open" && !(start >= winStart && end <= winEnd)) {
      return { ok: false, message: "That time isn't available. Please pick another time." };
    }
  }
  return { ok: true, dayStr };
}

/** Clip blocks to business hours of the day and merge overlaps (used by the 120-minute rule). */
export function normalizeBlocksToBusinessHours(dayDate, blocks, openUtcHour, closeUtcHour) {
  const open = new Date(dayDate);
  open.setUTCHours(openUtcHour, 0, 0, 0);
  const close = new Date(dayDate);
  close.setUTCHours(closeUtcHour, 0, 0, 0);

  const clipped = (blocks || [])
    .map((b) => {
      const s = new Date(b.start);
      const e = new Date(b.end);
      if (!Number.isFinite(s.getTime()) || !Number.isFinite(e.getTime())) return null;
      const start = new Date(Math.max(s.getTime(), open.getTime()));
      const end = new Date(Math.min(e.getTime(), close.getTime()));
      if (end <= start) return null;
      return { start, end };
    })
    .filter(Boolean)
    .sort((a, b) => a.start - b.start);

  const merged = [];
  for (const b of clipped) {
    const last = merged[merged.length - 1];
    if (last && b.start <= last.end) {
      last.end = new Date(Math.max(last.end.getTime(), b.end.getTime()));
    } else {
      merged.push(b);
    }
  }
  return merged;
}

/**
 * The 120-minute rule: a job may not leave a gap shorter than MIN_BOOKABLE_GAP_MINUTES before
 * the next block (a gap that runs to closing time is fine), and must end by closing.
 */
export function passesFragmentRule(start, serviceDurationMinutes, expandedBlocks, dayDate, openUtcHour, closeUtcHour) {
  const businessOpen = new Date(dayDate);
  businessOpen.setUTCHours(openUtcHour, 0, 0, 0);
  const serviceClose = new Date(dayDate);
  serviceClose.setUTCHours(closeUtcHour, 0, 0, 0);
  const serviceEnd = addMinutes(start, serviceDurationMinutes);
  if (serviceEnd > serviceClose) return false;

  let nextBoundary = serviceClose;
  for (const b of expandedBlocks) {
    if (b.start >= start && b.start < nextBoundary) nextBoundary = b.start;
  }
  const gapAfter = (nextBoundary - serviceEnd) / 60000;
  const isEndOfDay = nextBoundary.getTime() === serviceClose.getTime();
  if (!isEndOfDay && gapAfter > 0 && gapAfter < MIN_BOOKABLE_GAP_MINUTES) return false;
  return true;
}

/**
 * Travel gate: the crew must be able to drive in from the previous job and on to the next one.
 * Minutes come from Google routing. The first job of the day is not held to "leave base at
 * opening time": the calendar offers 8:00 AM on an empty day, so the server accepts it too.
 */
export function passesTravelGate({ start, end, prevEnd, minsIn, nextStart, minsOut }) {
  if (prevEnd && addMinutes(prevEnd, Number(minsIn) || 0) > start) return false;
  if (nextStart && addMinutes(end, Number(minsOut) || 0) > nextStart) return false;
  return true;
}

/** Latest job that ends at or before `start` (list sorted by scheduled_end). */
export function findPrevJob(jobsByEnd, start) {
  let ans = null;
  for (const j of jobsByEnd) {
    if (new Date(j.scheduled_end).getTime() <= start.getTime()) ans = j;
    else break;
  }
  return ans;
}

/** First job that starts at or after `end` (list sorted by scheduled_start). */
export function findNextJob(jobsByStart, end) {
  for (const j of jobsByStart) {
    if (new Date(j.scheduled_start).getTime() >= end.getTime()) return j;
  }
  return null;
}

