import { rateLimit, refuseIfLimited } from "../_rateLimit.js";
import { getCalendarClient, CALENDAR_READONLY } from "../_googleCalendar.js";
import { getServiceClient, requireEnv } from "../_supabase.js";
import { businessOpenClose, isValidDayString, parseInstant } from "../_bookingRules.js";

// The booking page asks for one week at a time; allow a little slack, not open-ended ranges.
const MAX_RANGE_DAYS = 14;

function nextDay(dayStr) {
  const d = new Date(`${dayStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Read-only endpoint: returns confirmed booking blocks from Google Calendar. 
 * This is intentionally minimal and redacts event details.
 *
 * Query params:
 *   timeMin: ISO string (required)
 *   timeMax: ISO string (required)
 */

export default async function handler(req, res) {
  // CORS (same-origin use; permissive enough for your own site)
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  const rl = await rateLimit(req, { key: "list-calendar-blocks", limit: 120, windowMs: 10 * 60 * 1000 });
  if (refuseIfLimited(res, rl)) return;
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });

  try {
    const min = parseInstant(req.query.timeMin);
    const max = parseInstant(req.query.timeMax);
    if (!min || !max || !(max > min)) return res.status(400).json({ error: "timeMin and timeMax must be valid times, timeMin first" });
    if (max - min > MAX_RANGE_DAYS * 86400000) return res.status(400).json({ error: `Range can be at most ${MAX_RANGE_DAYS} days` });
    const timeMin = min.toISOString();
    const timeMax = max.toISOString();

    const calendarId = requireEnv("GOOGLE_CALENDAR_ID").trim();
    const calendar = getCalendarClient(CALENDAR_READONLY);
    const supabase = getServiceClient();

    const resp = await calendar.events.list({
      calendarId,
      timeMin,
      timeMax,
      singleEvents: true,
      orderBy: "startTime",
      showDeleted: false,
      maxResults: 2500,
    });

    const items = resp.data.items || [];

    // =========================
// 1) Confirmed blocks from Google Calendar
// =========================
const confirmedBlocks = [];
for (const e of items) {
  if (e.status === "cancelled") continue;
  if (e.start?.dateTime && e.end?.dateTime) {
    const start = parseInstant(e.start.dateTime);
    const end = parseInstant(e.end.dateTime);
    if (start && end) confirmedBlocks.push({ start: start.toISOString(), end: end.toISOString(), status: "confirmed" });
    continue;
  }
  // All-day events block business hours (New York time) on every day they cover; end.date is exclusive.
  if (e.start?.date && e.end?.date && isValidDayString(e.start.date) && isValidDayString(e.end.date)) {
    for (let day = e.start.date, n = 0; (day < e.end.date || n === 0) && n < 31; day = nextDay(day), n++) {
      const { open, close } = businessOpenClose(day);
      if (close > min && open < max) confirmedBlocks.push({ start: open.toISOString(), end: close.toISOString(), status: "confirmed" });
    }
  }
}

// pending bookings — OVERLAP SAFE (must match check-availability logic)
const { data: pendingBookings, error: pendingError } = await supabase
  .from("bookings")
  .select("scheduled_start, scheduled_end")
  .eq("status", "pending")
  .lt("scheduled_start", timeMax)   // starts before window ends
  .gt("scheduled_end", timeMin);    // ends after window begins

if (pendingError) throw pendingError;

const pendingBlocks = (pendingBookings || []).map(b => ({
  start: b.scheduled_start,
  end: b.scheduled_end,
  status: "pending"
}));

// =========================
// 3) Merge and return
// =========================
return res.status(200).json({
  blocks: [...confirmedBlocks, ...pendingBlocks]
});

} catch (e) {
  console.error("list-calendar-blocks error:", e);
  return res.status(500).json({ error: "Server error" });
}
}
