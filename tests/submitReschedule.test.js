// Customer reschedule submission: only the holder of the booking's reschedule link may move it,
// the new slot must pass the booking rules, and the end time comes from the service.
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeSupabase } from "./fakeSupabase.js";

process.env.SUPABASE_URL ||= "http://fake";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "fake";

const VARIANT = { duration_minutes: 120, vehicle_size: "midsized", service: { category: "Combined Package", level: 2 } };
let sb;
let slotCalls;
let slotResult;
let emailResult;

// The handler grabs its client at import time, so hand it a proxy to each test's fresh fake.
const sbProxy = new Proxy({}, { get: (_t, k) => (typeof sb[k] === "function" ? sb[k].bind(sb) : sb[k]) });
mock.module("@supabase/supabase-js", { namedExports: { createClient: () => sbProxy } });
mock.module("../api/_subscriptions/cycleState.js", {
  namedExports: { validateCustomerReschedule: async () => ({ ok: true }) },
});
mock.module("../api/_email/sendRescheduleSubmittedEmail.js", {
  namedExports: { sendRescheduleSubmittedEmailCore: async () => emailResult },
});
mock.module("../api/_validateBookingSlot.js", {
  namedExports: {
    effectiveDurationMinutes: async (_sb, variant, addOnMinutes) => Number(variant.duration_minutes) + (Number(addOnMinutes) || 0),
    validateBookingSlot: async (_sb, args) => { slotCalls.push(args); return slotResult(args); },
  },
});

const { default: handler } = await import("../api/_handlers/submit-reschedule.js");

beforeEach(() => {
  slotCalls = [];
  emailResult = { success: true };
  slotResult = (args) => ({ ok: true, start: args.start, end: new Date(args.start.getTime() + args.durationMinutes * 60000), travelMinutes: 20 });
  sb = createFakeSupabase({
    bookings: [
      { id: "b-open", manage_token: "tok-open", status: "reschedule_requested", scheduled_start: "2026-12-01T15:00:00Z", scheduled_end: "2026-12-01T17:00:00Z", service_address: "1 Main St", add_ons_minutes: 30, google_event_id: null, service_variant: VARIANT, customers: { full_name: "A", email: "a@example.com" } },
      { id: "b-conf", manage_token: "tok-conf", status: "confirmed", scheduled_start: "2026-12-02T15:00:00Z", scheduled_end: "2026-12-02T17:00:00Z", service_variant: VARIANT, customers: { full_name: "B", email: "b@example.com" } },
    ],
  });
});

function call(body) {
  const res = { statusCode: 0, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return handler({ method: "POST", body }, res).then(() => res);
}

const NEW = { start: "2027-01-05T15:00:00.000Z", end: "2027-01-05T15:10:00.000Z" };
const row = async (id) => (await sb.from("bookings").select("*").eq("id", id).single()).data;

test("a booking id alone can no longer move a booking", async () => {
  const res = await call({ bookingId: "b-conf", ...NEW });
  assert.equal(res.statusCode, 400);
  assert.equal((await row("b-conf")).scheduled_start, "2026-12-02T15:00:00Z");
});

test("an unknown token is rejected", async () => {
  const res = await call({ token: "nope", ...NEW });
  assert.equal(res.statusCode, 404);
});

test("a valid token for a booking not awaiting reschedule is rejected", async () => {
  const res = await call({ token: "tok-conf", ...NEW });
  assert.equal(res.statusCode, 404);
  assert.equal((await row("b-conf")).status, "confirmed");
});

test("the link holder can reschedule; the end comes from service + add-ons, not the page", async () => {
  const res = await call({ token: "tok-open", ...NEW });
  assert.equal(res.statusCode, 200);
  const b = await row("b-open");
  assert.equal(b.scheduled_start, NEW.start);
  assert.equal(b.scheduled_end, "2027-01-05T17:30:00.000Z"); // 120 + 30 add-on minutes
  assert.equal(b.status, "pending");
  assert.equal(slotCalls[0].excludeBookingId, "b-open");
  assert.equal(slotCalls[0].serviceAddress, "1 Main St");
});

test("a slot that breaks the booking rules is refused and nothing changes", async () => {
  slotResult = () => ({ ok: false, statusCode: 409, message: "We're not booking appointments on that day." });
  const res = await call({ token: "tok-open", ...NEW });
  assert.equal(res.statusCode, 409);
  const b = await row("b-open");
  assert.equal(b.scheduled_start, "2026-12-01T15:00:00Z");
  assert.equal(b.status, "reschedule_requested");
});

test("an invalid start is refused before any lookup", async () => {
  const res = await call({ token: "tok-open", start: "not-a-date" });
  assert.equal(res.statusCode, 400);
  assert.equal(slotCalls.length, 0);
});

test("if the email fails, the old times and status come back", async () => {
  emailResult = { success: false, error: "down" };
  const res = await call({ token: "tok-open", ...NEW });
  assert.equal(res.statusCode, 500);
  const b = await row("b-open");
  assert.equal(b.status, "reschedule_requested");
  assert.equal(b.scheduled_start, "2026-12-01T15:00:00Z");
  assert.equal(b.scheduled_end, "2026-12-01T17:00:00Z");
});
