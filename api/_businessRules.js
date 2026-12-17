// Single source for the business rules that booking and availability must agree on:
// opening hours, open weekdays, business timezone and travel-fee tiers.
// Used by get-availability (what customers can pick) and _createBookingCore (what gets saved).
// Change a rule here and both sides change together.

export const BUSINESS_TZ = "America/New_York";
export const OPEN_HOUR = 8;   // 8:00 AM business time
export const CLOSE_HOUR = 18; // 6:00 PM business time
export const ALLOWED_WEEKDAYS = [1, 2, 3, 4, 5]; // Mon–Fri (0 = Sunday)

// Minutes the business timezone is ahead of UTC at `date` (e.g. -300 in NY winter).
export function tzOffsetMinutes(date, timeZone = BUSINESS_TZ) {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  });
  const parts = dtf.formatToParts(date);
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  const asUTC = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    Number(map.hour),
    Number(map.minute),
    Number(map.second)
  );
  return (asUTC - date.getTime()) / 60000;
}

// Hours to add to business-local time to get UTC on `dayStr` (YYYY-MM-DD), e.g. 5 in NY winter.
export function getOffsetHoursForDay(dayStr) {
  // noon UTC avoids DST edge cases
  const probe = new Date(`${dayStr}T12:00:00Z`);
  return -tzOffsetMinutes(probe, BUSINESS_TZ) / 60;
}

// Business-local midnight of `dayStr`, as a UTC Date.
export function getDayStartUtcForBusinessTZ(dayStr) {
  const offH = getOffsetHoursForDay(dayStr);
  return new Date(Date.parse(`${dayStr}T00:00:00Z`) + offH * 3600000);
}

// Opening and closing hour of `dayStr`, expressed as UTC hours.
export function getBusinessUtcHours(dayStr) {
  const offH = getOffsetHoursForDay(dayStr);
  return {
    openUtcHour: OPEN_HOUR + offH,
    closeUtcHour: CLOSE_HOUR + offH,
    offsetHours: offH
  };
}

// Travel-fee tier for a drive of `minutes` from the previous stop (or base) to the job.
// allowed=false means the address is outside the service radius (over 60 minutes).
export function travelFeeTier(minutes) {
  const m = Number(minutes);
  if (!Number.isFinite(m)) return { fee: 0, warning: false, tierLabel: "unknown", allowed: false };
  if (m <= 30) return { fee: 0, warning: false, tierLabel: "0-30", allowed: true };
  if (m <= 40) return { fee: 30, warning: false, tierLabel: "31-40", allowed: true };
  if (m <= 50) return { fee: 40, warning: false, tierLabel: "41-50", allowed: true };
  if (m <= 60) return { fee: 50, warning: true, tierLabel: "51-60", allowed: true };
  return { fee: 50, warning: true, tierLabel: "61+", allowed: false };
}

// Travel fee in dollars for a drive of `minutes`.
export function travelFeeFromMinutes(minutes) {
  return travelFeeTier(minutes).fee;
}
