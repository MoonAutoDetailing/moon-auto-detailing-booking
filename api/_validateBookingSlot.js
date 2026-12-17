// Server-side check that a booking slot follows the same rules the booking calendar uses.
// Runs when a booking is created (public, member, crew, non-manual admin) and when a customer
// submits a reschedule. Admin manual bookings skip it.

import getTravelMinutes from "./_routing/getTravelMinutes.js";
import { getDateEligibility } from "./_availabilityOverrides.js";
import { isSoloMode } from "./_staffingOverrides.js";
import { computeSoloEffectiveDuration } from "./_soloModeDuration.js";
import { checkAvailability, BLOCKING_STATUSES } from "./_availability.js";
import { ALLOWED_WEEKDAYS, getBusinessUtcHours } from "./_businessRules.js";
import { getCalendarClient, CALENDAR_READONLY } from "./_googleCalendar.js";
import { requireEnv } from "./_supabase.js";
import {
  businessDayOf,
  businessOpenClose,
  calendarEventToRange,
  checkSlotCalendarRules,
  findNextJob,
  findPrevJob,
  normalizeBlocksToBusinessHours,
  passesFragmentRule,
  passesTravelGate
} from "./_bookingRules.js";

const SLOT_TAKEN = "Time slot no longer available.";
const TRAVEL_FAILED = "We couldn't verify travel time for this address. Please double-check the address or try again.";
const OUTSIDE_RADIUS = "This address is outside our service radius for that time.";

/**
 * Job length in minutes for a variant on a day: service + add-ons, stretched on Solo Mode days.
 * variantRow: { duration_minutes, vehicle_size, service: { category, level } }.
 */
export async function effectiveDurationMinutes(supabase, variantRow, addOnMinutes, dayStr) {
  const base = Number(variantRow?.duration_minutes);
  if (!Number.isFinite(base) || base <= 0) return null;
  const withAddOns = base + Math.max(0, Number(addOnMinutes) || 0);
  if (await isSoloMode(supabase, dayStr)) {
    const solo = computeSoloEffectiveDuration(
      withAddOns,
      variantRow.service?.category ?? null,
      variantRow.service?.level ?? null,
      variantRow.vehicle_size ?? null
    );
    return solo.effective_duration_minutes;
  }
  return withAddOns;
}

async function fetchDayCalendarJobs(dayStart, excludeEventId, baseAddress) {
  const dayEnd = new Date(dayStart.getTime() + 1440 * 60000);
  const calendar = getCalendarClient(CALENDAR_READONLY);
  const resp = await calendar.events.list({
    calendarId: requireEnv("GOOGLE_CALENDAR_ID").trim(),
    timeMin: dayStart.toISOString(),
    timeMax: dayEnd.toISOString(),
    singleEvents: true,
    orderBy: "startTime",
    showDeleted: false,
    maxResults: 2500
  });
  const jobs = [];
  for (const e of resp.data.items || []) {
    if (excludeEventId && e.id === excludeEventId) continue;
    const r = calendarEventToRange(e);
    if (!r) continue;
    const loc = (e.location || "").trim();
    jobs.push({
      scheduled_start: r.start.toISOString(),
      scheduled_end: r.end.toISOString(),
      service_address: loc.length > 5 ? loc : baseAddress
    });
  }
  return jobs;
}

/**
 * Validate a slot and work out its drive-in time.
 * @returns {Promise<{ ok: true, start: Date, end: Date, dayStr: string, travelMinutes: number }
 *   | { ok: false, statusCode: number, message: string }>}
 */
export async function validateBookingSlot(supabase, {
  start,
  durationMinutes,
  serviceAddress,
  excludeBookingId = null,
  excludeEventId = null,
  now = new Date()
}) {
  const baseAddress = (process.env.BASE_ADDRESS || "").trim();
  const minutes = Number(durationMinutes);
  if (!(start instanceof Date) || !Number.isFinite(start.getTime()) || !Number.isFinite(minutes) || minutes <= 0) {
    return { ok: false, statusCode: 400, message: "That time isn't valid. Please pick a time on the calendar." };
  }
  const end = new Date(start.getTime() + minutes * 60000);
  const dayStr = businessDayOf(start);

  // 1) Day and hours: weekday or override, opening hours, time-range overrides, past, horizon.
  const eligibility = await getDateEligibility(dayStr, ALLOWED_WEEKDAYS);
  const rules = checkSlotCalendarRules({ start, end, eligibility, now });
  if (!rules.ok) return { ok: false, statusCode: 409, message: rules.message };

  // 2) No overlap with calendar events or bookings that hold their time.
  const free = await checkAvailability(start.toISOString(), end.toISOString(), { excludeBookingId, excludeEventId });
  if (!free) return { ok: false, statusCode: 409, message: SLOT_TAKEN };

  // 3) The day's other jobs, for the 120-minute rule and the travel gate.
  const { dayStart, open, close } = businessOpenClose(dayStr);
  const { openUtcHour, closeUtcHour } = getBusinessUtcHours(dayStr);
  const dayEnd = new Date(dayStart.getTime() + 1440 * 60000);
  let q = supabase
    .from("bookings")
    .select("id, scheduled_start, scheduled_end, service_address, status")
    .in("status", BLOCKING_STATUSES)
    .gte("scheduled_start", dayStart.toISOString())
    .lte("scheduled_start", dayEnd.toISOString());
  if (excludeBookingId) q = q.neq("id", excludeBookingId);
  const { data: dayBookings, error } = await q;
  if (error) throw error;
  const dbJobs = (dayBookings || []).filter((b) => b.id !== excludeBookingId);
  const calendarJobs = await fetchDayCalendarJobs(dayStart, excludeEventId, baseAddress);
  const jobs = [...dbJobs, ...calendarJobs];

  const blocks = normalizeBlocksToBusinessHours(
    dayStart,
    jobs.map((j) => ({ start: j.scheduled_start, end: j.scheduled_end })),
    openUtcHour,
    closeUtcHour
  );
  if (!passesFragmentRule(start, minutes, blocks, dayStart, openUtcHour, closeUtcHour)) {
    return { ok: false, statusCode: 409, message: "That time would leave a gap we can't fill. Please pick another time." };
  }

  // 4) Travel: from the previous stop (or base) in, and on to the next stop.
  const byEnd = [...jobs].sort((a, b) => new Date(a.scheduled_end) - new Date(b.scheduled_end));
  const byStart = [...jobs].sort((a, b) => new Date(a.scheduled_start) - new Date(b.scheduled_start));
  const prev = findPrevJob(byEnd, start);
  const next = findNextJob(byStart, end);
  const candidate = String(serviceAddress || "").trim();
  const origin = prev ? (prev.service_address || "").trim() || baseAddress : baseAddress;

  const cache = { geocodeCache: new Map(), routeCache: new Map() };
  let minsIn;
  let minsOut = 0;
  try {
    minsIn = await getTravelMinutes(origin, candidate, cache, { strict: true });
    const nextAddress = next ? (next.service_address || "").trim() : "";
    if (next && nextAddress) {
      minsOut = await getTravelMinutes(candidate, nextAddress, cache, { strict: true });
    }
  } catch (routingErr) {
    return { ok: false, statusCode: 400, message: TRAVEL_FAILED };
  }
  if (!Number.isFinite(Number(minsIn))) return { ok: false, statusCode: 400, message: TRAVEL_FAILED };
  if (minsIn > 60) return { ok: false, statusCode: 409, message: OUTSIDE_RADIUS };

  // Drive checks only count jobs inside business hours, like the calendar does on open days
  // (an evening personal event doesn't cancel the last slot). The fee still uses `prev`.
  const inHours = (j) => j && new Date(j.scheduled_start) < close && new Date(j.scheduled_end) > open;
  const gate = passesTravelGate({
    start,
    end,
    prevEnd: inHours(prev) ? new Date(prev.scheduled_end) : null,
    minsIn,
    nextStart: inHours(next) ? new Date(next.scheduled_start) : null,
    minsOut
  });
  if (!gate) return { ok: false, statusCode: 409, message: SLOT_TAKEN };

  return { ok: true, start, end, dayStr, travelMinutes: minsIn };
}
