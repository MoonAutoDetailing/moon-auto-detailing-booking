import { createClient } from "@supabase/supabase-js";
import { getCalendarClient, CALENDAR_READONLY } from "./_googleCalendar.js";

function requireEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env ${name}`);
  return v;
}

/**
 * Fetches calendar events and pending/confirmed bookings in [timeMin, timeMax],
 * then returns whether the slot [startIso, endIso] does not overlap any block.
 * Used by check-availability.js and create-booking.js.
 */
export async function checkAvailability(startIso, endIso) {
  const supabase = createClient(
    requireEnv("SUPABASE_URL"),
    requireEnv("SUPABASE_SERVICE_ROLE_KEY")
  );

  const calendarId = requireEnv("GOOGLE_CALENDAR_ID").trim();
  const calendar = getCalendarClient(CALENDAR_READONLY);

  const resp = await calendar.events.list({
    calendarId,
    timeMin: startIso,
    timeMax: endIso,
    singleEvents: true,
    orderBy: "startTime",
    showDeleted: false,
    maxResults: 250
  });
  const items = resp.data.items || [];

  const blocks = [];
  for (const e of items) {
    if (e.status === "cancelled") continue;
    if (e.start?.dateTime && e.end?.dateTime) {
      blocks.push({ start: e.start.dateTime, end: e.end.dateTime });
      continue;
    }
    if (e.start?.date && e.end?.date) {
      const day = e.start.date;
      blocks.push({ start: `${day}T08:00:00`, end: `${day}T18:00:00` });
    }
  }

  const { data: bookings } = await supabase
    .from("bookings")
    .select("scheduled_start, scheduled_end")
    .in("status", ["confirmed", "pending"])
    .lt("scheduled_start", endIso)
    .gt("scheduled_end", startIso);

  for (const b of bookings || []) {
    blocks.push({ start: b.scheduled_start, end: b.scheduled_end });
  }

  for (const b of blocks) {
    if (b.start < endIso && b.end > startIso) return false;
  }
  return true;
}
