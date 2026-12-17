import { getCalendarClient, CALENDAR_READONLY } from "./_googleCalendar.js";
import { getServiceClient, requireEnv } from "./_supabase.js";
import { calendarEventToRange, parseInstant, rangesOverlap } from "./_bookingRules.js";

// Booking statuses that hold their time slot (same set get-availability shows as taken;
// "confirming" is the short lock while a booking is being confirmed).
export const BLOCKING_STATUSES = ["confirmed", "pending", "completed", "confirming"];

/**
 * Returns whether [start, end] is clear of Google Calendar events and of bookings that hold
 * their slot. Times are compared as real instants, so any UTC offset works, and all-day
 * events block business hours on each day they cover.
 * Options: excludeBookingId / excludeEventId skip the booking being moved and its own event.
 * Used by check-availability, admin-booking-add-ons, admin reschedule and the slot validator.
 */
export async function checkAvailability(startIso, endIso, { excludeBookingId = null, excludeEventId = null } = {}) {
  const start = parseInstant(startIso);
  const end = parseInstant(endIso);
  if (!start || !end || !(end > start)) return false;

  const supabase = getServiceClient();
  const calendarId = requireEnv("GOOGLE_CALENDAR_ID").trim();
  const calendar = getCalendarClient(CALENDAR_READONLY);

  const resp = await calendar.events.list({
    calendarId,
    timeMin: start.toISOString(),
    timeMax: end.toISOString(),
    singleEvents: true,
    orderBy: "startTime",
    showDeleted: false,
    maxResults: 250
  });
  for (const e of resp.data.items || []) {
    if (excludeEventId && e.id === excludeEventId) continue;
    const r = calendarEventToRange(e);
    if (r && rangesOverlap(start, end, r.start, r.end)) return false;
  }

  let q = supabase
    .from("bookings")
    .select("id, scheduled_start, scheduled_end")
    .in("status", BLOCKING_STATUSES)
    .lt("scheduled_start", end.toISOString())
    .gt("scheduled_end", start.toISOString());
  if (excludeBookingId) q = q.neq("id", excludeBookingId);
  const { data: bookings, error } = await q;
  if (error) throw error;

  for (const b of bookings || []) {
    if (excludeBookingId && b.id === excludeBookingId) continue;
    const bs = parseInstant(b.scheduled_start);
    const be = parseInstant(b.scheduled_end);
    if (bs && be && rangesOverlap(start, end, bs, be)) return false;
  }
  return true;
}
