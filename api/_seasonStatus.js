// Off-season switch. While closed, the public booking endpoint refuses new bookings and the
// booking page shows the waitlist. Maintenance members book through create-member-booking.
// To reopen in the spring: set SEASON_CLOSED_DEFAULT to false, or set the Vercel env var
// BOOKING_SEASON_CLOSED=false (env var wins when present).
const SEASON_CLOSED_DEFAULT = true;

export const SEASON_CLOSED_MESSAGE =
  "We're closed for the season. Through the winter we're only servicing vehicles enrolled in our Maintenance Programs. Join the waitlist and we'll reach out in the spring.";

export function isSeasonClosed() {
  const env = process.env.BOOKING_SEASON_CLOSED;
  if (env === "false") return false;
  if (env === "true") return true;
  return SEASON_CLOSED_DEFAULT;
}
