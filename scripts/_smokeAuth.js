// Shared sign-in and safety guard for the smoke-test scripts.
//
// Sign-in: the shared admin password is retired, so scripts sign in like a person does,
// with a real owner/manager account: SMOKE_EMAIL and SMOKE_PASSWORD (type them yourself when
// you run a script; never commit them).
//
// Guard: these scripts create and change bookings. They refuse to run against the live site
// or the live database unless SMOKE_ALLOW_LIVE=yes-live is set on purpose.

const LIVE_HOSTS = ["moonautodetailingbooking.com", "www.moonautodetailingbooking.com", "moonautodetailing.com", "www.moonautodetailing.com"];
const LIVE_SUPABASE_REF = "qgmhugztrpiprnqmcyan";

export function assertSafeTarget(baseUrl) {
  if (process.env.SMOKE_ALLOW_LIVE === "yes-live") {
    console.warn("SMOKE_ALLOW_LIVE=yes-live: running against whatever BASE_URL points at. Cancel any test bookings afterwards.");
    return;
  }
  let host = "";
  try { host = new URL(baseUrl).hostname.toLowerCase(); } catch {}
  if (!host) {
    console.error("Set BASE_URL (or PUBLIC_BASE_URL) to a Vercel preview URL.");
    process.exit(1);
  }
  if (LIVE_HOSTS.includes(host)) {
    console.error(`Refusing to run against the live site (${host}). Use a preview URL, which uses the test database.`);
    process.exit(1);
  }
  if (String(process.env.SUPABASE_URL || "").includes(LIVE_SUPABASE_REF)) {
    console.error("Refusing to run with the live SUPABASE_URL. Use the test project.");
    process.exit(1);
  }
}

export function requireSmokeLogin() {
  for (const name of ["SMOKE_EMAIL", "SMOKE_PASSWORD"]) {
    if (!process.env[name]) {
      console.error(`Missing ${name}: sign in with an owner or manager account on the test database.`);
      process.exit(1);
    }
  }
}

/** Body for POST /api/staff-login. */
export function smokeCredentials() {
  requireSmokeLogin();
  return { email: process.env.SMOKE_EMAIL, password: process.env.SMOKE_PASSWORD };
}
