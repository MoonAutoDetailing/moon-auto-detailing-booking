// Admin "Send reschedule link" and "Cancel booking" run in one call each. These check the
// order of steps, stop-on-failure rules and that the old single-step calls are unchanged.
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeSupabase } from "./fakeSupabase.js";

process.env.SUPABASE_URL ||= "http://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-key";
process.env.GOOGLE_CALENDAR_ID = "cal@example.com";

let sb;
let log;
let calendarFails;
let emailResult;
let cancelEmailFails;

mock.module("@supabase/supabase-js", { namedExports: { createClient: () => sb } });
mock.module("../api/_verifyAdmin.js", { defaultExport: async () => ({ ok: true, admin: { id: "m1", role: "owner" } }) });
mock.module("../api/_googleCalendar.js", {
  namedExports: {
    CALENDAR_READONLY: "ro",
    CALENDAR_READWRITE: "rw",
    getCalendarClient: () => ({
      events: {
        delete: async ({ eventId }) => {
          log.push(`calendar.delete ${eventId}`);
          if (calendarFails) throw new Error("google down");
        },
      },
    }),
  },
});
mock.module("../api/_email/sendRescheduleLinkEmail.js", {
  namedExports: {
    sendRescheduleLinkEmailCore: async ({ email, manageToken }) => {
      log.push(`email.reschedule ${email} ${manageToken}`);
      return emailResult;
    },
  },
});
mock.module("../api/_email/sendBookingCancelledEmail.js", {
  namedExports: {
    sendBookingCancelledEmailCore: async (id) => {
      log.push(`email.cancelled ${id}`);
      if (cancelEmailFails) throw new Error("resend down");
    },
  },
});
mock.module("../api/_subscriptions/cycleState.js", { namedExports: { onBookingCancelled: async () => {} } });
mock.module("../api/_crmWorkflow.js", {
  namedExports: { ensureCancellationFollowUpTask: async () => {}, reconcileCustomerLifecycle: async () => {} },
});

const { default: requestReschedule } = await import("../api/_handlers/admin-request-reschedule.js");
const { default: cancelBooking } = await import("../api/_handlers/admin-cancel-booking.js");

function call(handler, body) {
  const res = { statusCode: 0, body: null, headers: {} };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.setHeader = (k, v) => { res.headers[k] = v; };
  res.end = () => res;
  return Promise.resolve(handler({ method: "POST", body, headers: {} }, res)).then(() => res);
}

function booking(extra = {}) {
  return {
    id: "bk1", status: "confirmed", customer_id: "c1", manage_token: "tok-1",
    google_event_id: "ev1", google_event_html_link: "https://cal/ev1",
    base_price: 200, travel_fee: 0, total_price: 200,
    customers: { full_name: "Alpha Test", email: "alpha@example.com" },
    service_variants: { price: 200, services: { category: "Interior", level: 2 } },
    ...extra,
  };
}
const row = async () => (await sb.from("bookings").select("*").eq("id", "bk1").maybeSingle()).data;

beforeEach(() => {
  log = [];
  calendarFails = false;
  emailResult = { success: true };
  cancelEmailFails = false;
});

test("reschedule, one call: deletes the event, marks reschedule_requested, then emails the link", async () => {
  sb = createFakeSupabase({ bookings: [booking()] });
  const res = await call(requestReschedule, { bookingId: "bk1", withCalendarAndEmail: true });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.email_sent, true);
  assert.deepEqual(log, ["calendar.delete ev1", "email.reschedule alpha@example.com tok-1"]);
  const r = await row();
  assert.equal(r.status, "reschedule_requested");
  assert.equal(r.google_event_id, null);
  assert.equal(r.google_event_html_link, null);
});

test("reschedule, one call: no calendar event means no delete, the rest still runs", async () => {
  sb = createFakeSupabase({ bookings: [booking({ google_event_id: null })] });
  const res = await call(requestReschedule, { bookingId: "bk1", withCalendarAndEmail: true });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(log, ["email.reschedule alpha@example.com tok-1"]);
  assert.equal((await row()).status, "reschedule_requested");
});

test("reschedule, one call: calendar failure stops before the status change and the email", async () => {
  sb = createFakeSupabase({ bookings: [booking()] });
  calendarFails = true;
  const res = await call(requestReschedule, { bookingId: "bk1", withCalendarAndEmail: true });
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.ok, false);
  assert.equal(res.body.step, "calendar");
  assert.deepEqual(log, ["calendar.delete ev1"]);
  const r = await row();
  assert.equal(r.status, "confirmed");
  assert.equal(r.google_event_id, "ev1");
});

test("reschedule, one call: wrong status stops before the email", async () => {
  sb = createFakeSupabase({ bookings: [booking({ status: "completed", google_event_id: null })] });
  const res = await call(requestReschedule, { bookingId: "bk1", withCalendarAndEmail: true });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.step, "status");
  assert.deepEqual(log, []);
});

test("reschedule, one call: email failure is reported after the status change", async () => {
  sb = createFakeSupabase({ bookings: [booking()] });
  emailResult = { success: false, error: "bounce" };
  const res = await call(requestReschedule, { bookingId: "bk1", withCalendarAndEmail: true });
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.step, "email");
  assert.equal((await row()).status, "reschedule_requested");
});

test("reschedule, old single step (no flag): only the status changes", async () => {
  sb = createFakeSupabase({ bookings: [booking()] });
  const res = await call(requestReschedule, { bookingId: "bk1" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.booking.status, "reschedule_requested");
  assert.equal("email_sent" in res.body, false);
  assert.equal("step" in res.body, false);
  assert.deepEqual(log, []);
  assert.equal((await row()).google_event_id, "ev1");
});

test("reschedule: unknown booking with the flag is a 404", async () => {
  sb = createFakeSupabase({ bookings: [] });
  const res = await call(requestReschedule, { bookingId: "nope", withCalendarAndEmail: true });
  assert.equal(res.statusCode, 404);
  assert.deepEqual(log, []);
});

test("cancel with sendEmail: cancels, removes the event, then sends the cancellation email", async () => {
  sb = createFakeSupabase({ bookings: [booking()] });
  const res = await call(cancelBooking, { bookingId: "bk1", sendEmail: true });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, email_sent: true });
  assert.deepEqual(log, ["calendar.delete ev1", "email.cancelled bk1"]);
  assert.equal((await row()).status, "cancelled");
});

test("cancel with sendEmail: an email failure never undoes or fails the cancel", async () => {
  sb = createFakeSupabase({ bookings: [booking()] });
  cancelEmailFails = true;
  const res = await call(cancelBooking, { bookingId: "bk1", sendEmail: true });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, email_sent: false });
  assert.equal((await row()).status, "cancelled");
});

test("cancel with sendEmail: already cancelled still sends, as the page used to", async () => {
  sb = createFakeSupabase({ bookings: [booking({ status: "cancelled", google_event_id: null })] });
  const res = await call(cancelBooking, { bookingId: "bk1", sendEmail: true });
  assert.deepEqual(res.body, { ok: true, already_cancelled: true, email_sent: true });
  assert.deepEqual(log, ["email.cancelled bk1"]);
});

test("cancel without the flag: same as before, no email", async () => {
  sb = createFakeSupabase({ bookings: [booking()] });
  const res = await call(cancelBooking, { bookingId: "bk1" });
  assert.deepEqual(res.body, { ok: true });
  assert.deepEqual(log, ["calendar.delete ev1"]);
});

test("cancel: calendar failure is a 500 and the booking stays as it was", async () => {
  sb = createFakeSupabase({ bookings: [booking()] });
  calendarFails = true;
  const res = await call(cancelBooking, { bookingId: "bk1", sendEmail: true });
  assert.equal(res.statusCode, 500);
  assert.equal((await row()).status, "confirmed");
  assert.deepEqual(log, ["calendar.delete ev1"]);
});
