// One place that turns GOOGLE_SERVICE_ACCOUNT_JSON (base64 service-account JSON) into a
// Google Calendar client. Every booking, availability and admin calendar call uses this.
import { google } from "googleapis";

export const CALENDAR_READONLY = "https://www.googleapis.com/auth/calendar.readonly";
export const CALENDAR_READWRITE = "https://www.googleapis.com/auth/calendar";

function requireEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env ${name}`);
  return v;
}

/**
 * Google Calendar v3 client for the business service account.
 * @param {string} scope CALENDAR_READONLY for reads, CALENDAR_READWRITE to create/update/delete events.
 */
export function getCalendarClient(scope = CALENDAR_READWRITE) {
  const creds = JSON.parse(
    Buffer.from(requireEnv("GOOGLE_SERVICE_ACCOUNT_JSON"), "base64").toString("utf-8")
  );
  const auth = new google.auth.JWT({
    email: creds.client_email,
    // Keys stored with literal "\n" sequences need real newlines.
    key: String(creds.private_key || "").replace(/\\n/g, "\n"),
    scopes: [scope]
  });
  return google.calendar({ version: "v3", auth });
}
