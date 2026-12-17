// Off-season switch, server side. The switch itself lives in /season.js at the repo root,
// which the booking and maintenance pages also load, so pages and server always agree.
// While closed, the public booking endpoint and new subscriptions are refused and the
// booking page shows the waitlist. Maintenance members book through create-member-booking.
import fs from "node:fs";

export const SEASON_CLOSED_MESSAGE =
  "We're closed for the season. Through the winter we're only servicing vehicles enrolled in our Maintenance Programs. Join the waitlist and we'll reach out in the spring.";

const SEASON_FILE = new URL("../season.js", import.meta.url);

// Reads `window.MAD_SEASON_CLOSED = true|false;` out of the season file's text.
export function parseSeasonFile(text) {
  const lines = String(text).split("\n").filter((l) => !l.trim().startsWith("//"));
  const m = lines.join("\n").match(/window\.MAD_SEASON_CLOSED\s*=\s*(true|false)\s*;/);
  return m ? m[1] === "true" : null;
}

let cached;

export function isSeasonClosed() {
  if (cached !== undefined) return cached;
  let value = null;
  try {
    value = parseSeasonFile(fs.readFileSync(SEASON_FILE, "utf-8"));
  } catch (err) {
    console.error("season: could not read season.js", err?.message || err);
  }
  if (value === null) {
    // Fail closed: refusing a public booking is recoverable, double-booking the off-season is not.
    console.error("season: season.js missing or unreadable, treating season as closed");
    value = true;
  }
  cached = value;
  return cached;
}
