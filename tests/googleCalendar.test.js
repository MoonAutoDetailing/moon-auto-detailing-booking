import { test } from "node:test";
import assert from "node:assert/strict";
import { getCalendarClient, CALENDAR_READONLY, CALENDAR_READWRITE } from "../api/_googleCalendar.js";

function setServiceAccount(privateKey) {
  const json = JSON.stringify({ client_email: "svc@example.iam.gserviceaccount.com", private_key: privateKey });
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = Buffer.from(json, "utf-8").toString("base64");
}

test("builds a calendar client with the requested scope", () => {
  setServiceAccount("-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n");
  const read = getCalendarClient(CALENDAR_READONLY);
  assert.equal(typeof read.events.list, "function");
  assert.deepEqual(read.context._options.auth.scopes, [CALENDAR_READONLY]);
  const write = getCalendarClient(CALENDAR_READWRITE);
  assert.deepEqual(write.context._options.auth.scopes, [CALENDAR_READWRITE]);
  assert.deepEqual(getCalendarClient().context._options.auth.scopes, [CALENDAR_READWRITE]);
});

test("turns literal \\n in the private key into real newlines", () => {
  setServiceAccount("-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n");
  const key = getCalendarClient(CALENDAR_READONLY).context._options.auth.key;
  assert.equal(key, "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n");
  assert.equal(getCalendarClient(CALENDAR_READONLY).context._options.auth.email, "svc@example.iam.gserviceaccount.com");
});

test("missing service account fails loudly", () => {
  delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  assert.throws(() => getCalendarClient(), /Missing env GOOGLE_SERVICE_ACCOUNT_JSON/);
});

test("service-account credentials work pasted as raw JSON or base64", async () => {
  const { parseServiceAccount } = await import("../api/_googleCalendar.js");
  const json = JSON.stringify({ client_email: "svc@x.iam.gserviceaccount.com", private_key: "-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n" });
  assert.equal(parseServiceAccount(json).client_email, "svc@x.iam.gserviceaccount.com");
  assert.equal(parseServiceAccount("  " + json + "\n").client_email, "svc@x.iam.gserviceaccount.com");
  assert.equal(parseServiceAccount(Buffer.from(json).toString("base64")).client_email, "svc@x.iam.gserviceaccount.com");
  assert.throws(() => parseServiceAccount("not json"), /not valid service-account JSON/);
});
