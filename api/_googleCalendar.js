// One place that turns GOOGLE_SERVICE_ACCOUNT_JSON into a Google Calendar client. The value
// may be the service-account JSON file pasted as is, or that JSON base64-encoded. Every booking, availability and admin calendar call uses this.
import { google } from "googleapis";

export const CALENDAR_READONLY = "https://www.googleapis.com/auth/calendar.readonly";
export const CALENDAR_READWRITE = "https://www.googleapis.com/auth/calendar";

function requireEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env ${name}`);
  return v;
}

/** Service-account credentials from raw JSON or base64 JSON. */
export function parseServiceAccount(value) {
  const raw = String(value).trim();
  const text = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf-8");
  let creds;
  try {
    creds = JSON.parse(text);
  } catch {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is not valid service-account JSON (raw or base64)");
  }
  if (!creds.client_email || !creds.private_key) {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key");
  }
  return creds;
}

/**
 * Google Calendar v3 client for the business service account.
 * @param {string} scope CALENDAR_READONLY for reads, CALENDAR_READWRITE to create/update/delete events.
 */
export function getCalendarClient(scope = CALENDAR_READWRITE) {
  const creds = parseServiceAccount(requireEnv("GOOGLE_SERVICE_ACCOUNT_JSON"));
  const auth = new google.auth.JWT({
    email: creds.client_email,
    // Keys stored with literal "\n" sequences need real newlines.
    key: String(creds.private_key || "").replace(/\\n/g, "\n"),
    scopes: [scope]
  });
  return google.calendar({ version: "v3", auth });
}
