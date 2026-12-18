// Security S3: server-side booking rules. The browser no longer decides the job length,
// a slot has to follow the same day/hours/overlap/gap/travel rules as the booking calendar,
// closed bookings can't be revived through old links, and the plan price tier comes from
// the booked service. Admin manual times stay exempt.
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeSupabase } from "./fakeSupabase.js";

process.env.SUPABASE_URL ||= "http://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-key";
process.env.GOOGLE_CALENDAR_ID ||= "cal@test";
process.env.BASE_ADDRESS ||= "1 Base Rd, Valatie, NY";

let sb;
let calEvents;
let travel;
let travelCalls;

// Proxy so modules that grab a client at import time still see each test's fresh fake.
const sbProxy = new Proxy({}, { get: (_t, k) => (typeof sb[k] === "function" ? sb[k].bind(sb) : sb[k]) });
mock.module("@supabase/supabase-js", { namedExports: { createClient: () => sbProxy } });
mock.module("../api/_googleCalendar.js", {
  namedExports: {
    CALENDAR_READONLY: "ro",
    CALENDAR_READWRITE: "rw",
    getCalendarClient: () => ({
      events: {
        list: async ({ timeMin, timeMax }) => ({
          data: {
            items: calEvents.filter((e) => {
              const s = e.start.dateTime || `${e.start.date}T00:00:00Z`;
              const en = e.end.dateTime || `${e.end.date}T23:59:59Z`;
              return new Date(s) < new Date(timeMax) && new Date(en) > new Date(timeMin);
            })
          }
        }),
        delete: async () => ({}),
        patch: async () => ({})
      }
    })
  }
});
mock.module("../api/_routing/getTravelMinutes.js", {
  defaultExport: async (o, d) => { travelCalls.push([o, d]); return travel(o, d); }
});
mock.module("../api/_availabilityOverrides.js", {
  namedExports: {
    // Plain Mon–Fri, no overrides.
    getDateEligibility: async (dayStr, weekdays) => {
      const wd = new Date(`${dayStr}T12:00:00Z`).getUTCDay();
      return { allowed: weekdays.includes(wd), override: null, timeRangeFilter: null };
    }
  }
});
mock.module("../api/_staffingOverrides.js", { namedExports: { isSoloMode: async () => false } });
mock.module("../api/_addOns.js", {
  namedExports: {
    resolveBookingAddOns: async () => ({ ok: true, lines: [], total: 0, minutes: 0, quotePending: false }),
    photoRequirementsFor: () => [],
    checkRequestPhotos: async () => ({ ok: true, rows: [] }),
    saveBookingAddOns: async () => {},
    saveBookingPhotos: async () => {}
  }
});
mock.module("../api/_subscriptions/cycleState.js", {
  namedExports: {
    linkBookingToCycle: async () => ({ ok: true }),
    pushbackFeeFor: () => ({ pushback_fee_applied: false, pushback_fee_amount: 0 }),
    onBookingCancelled: async () => {},
    onAdminReschedule: async () => {},
    normalizePlanCategory: (value) => {
      const v = String(value || "").toLowerCase();
      if (v.includes("combined") || v.includes("full")) return "combined";
      if (v.includes("interior")) return "interior";
      if (v.includes("exterior")) return "exterior";
      return null;
    }
  }
});
mock.module("../api/_discountCode.js", { namedExports: { getActiveDiscountCode: async () => null, normalizeDiscountCode: (c) => c } });
mock.module("../api/_verifyAdmin.js", { defaultExport: async () => ({ ok: true, admin: { id: "o1", role: "owner" } }) });
mock.module("../api/_seasonStatus.js", { namedExports: { isSeasonClosed: () => false, SEASON_CLOSED_MESSAGE: "closed", parseSeasonFile: () => false } });
mock.module("../api/_crmWorkflow.js", { namedExports: { ensureCancellationFollowUpTask: async () => {}, reconcileCustomerLifecycle: async () => {} } });
mock.module("../api/_email/sendSubscriptionCreatedEmail.js", { namedExports: { sendSubscriptionCreatedEmailCore: async () => {} } });
mock.module("../api/_email/sendBookingCancelledEmail.js", { namedExports: { sendBookingCancelledEmailCore: async () => ({ success: true }) } });
mock.module("../api/_email/sendRescheduleLinkEmail.js", { namedExports: { sendRescheduleLinkEmailCore: async () => ({ success: true }) } });
mock.module("../api/_email/sendBookingRescheduledEmail.js", { namedExports: { sendBookingRescheduledEmailCore: async () => ({ success: true }) } });

const { getDayStartUtcForBusinessTZ } = await import("../api/_businessRules.js");
const { checkAvailability } = await import("../api/_availability.js");
const { validateBookingSlot } = await import("../api/_validateBookingSlot.js");
const { createBookingCore } = await import("../api/_createBookingCore.js");
const { default: customerReschedule } = await import("../api/_handlers/customer-reschedule-booking.js");
const { default: customerCancel } = await import("../api/_handlers/customer-cancel-booking.js");
const { default: createSubscription } = await import("../api/_handlers/create-subscription.js");
const { default: adminReschedule } = await import("../api/_handlers/admin-reschedule-booking.js");
const { default: getAvailability } = await import("../api/_handlers/get-availability.js");

// Dates relative to today so the tests never go stale: the Tuesday 3–4 weeks out, and the
// Saturday after it. at(day, h, m) is that New York wall-clock time.
function dayString(offsetDays) {
  const d = new Date();
  d.setUTCHours(12, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}
let tueOffset = 21;
while (new Date(`${dayString(tueOffset)}T12:00:00Z`).getUTCDay() !== 2) tueOffset++;
const TUE = dayString(tueOffset);
const SAT = dayString(tueOffset + 4);
const at = (day, h, m = 0) => new Date(getDayStartUtcForBusinessTZ(day).getTime() + (h * 60 + m) * 60000);
const iso = (day, h, m = 0) => at(day, h, m).toISOString();

const VARIANT = { id: "sv1", price: 200, vehicle_size: "midsized", duration_minutes: 120, active: true, service: { category: "Combined Package", level: 2 }, services: { category: "Combined Package" } };

beforeEach(() => {
  calEvents = [];
  travelCalls = [];
  travel = () => 20;
  sb = createFakeSupabase({ bookings: [], service_variants: [{ ...VARIANT }], subscriptions: [] });
});

function res() {
  const r = { statusCode: 0, body: null, headers: {} };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.end = () => r;
  r.setHeader = (k, v) => { r.headers[k] = v; };
  return r;
}
async function call(handler, req) {
  const r = res();
  await handler({ method: "POST", headers: {}, ...req }, r);
  return r;
}
const row = async (t, id) => (await sb.from(t).select("*").eq("id", id).single()).data;

// ---------- checkAvailability: real instants, real all-day events ----------

test("calendar event written with a -05:00 offset blocks the same time written in UTC", async () => {
  const s = at(TUE, 10), e = at(TUE, 12);
  const off = (d) => new Date(d.getTime() - 5 * 3600000).toISOString().replace(".000Z", "-05:00");
  calEvents = [{ id: "ev1", start: { dateTime: off(s) }, end: { dateTime: off(e) } }];
  assert.equal(await checkAvailability(iso(TUE, 10, 30), iso(TUE, 11, 30)), false);
  assert.equal(await checkAvailability(iso(TUE, 10, 30), iso(TUE, 11, 30), { excludeEventId: "ev1" }), true);
});

test("an all-day event blocks a 3 PM job (it used to be read as 8–6 UTC)", async () => {
  calEvents = [{ id: "off", start: { date: TUE }, end: { date: dayString(tueOffset + 1) } }];
  assert.equal(await checkAvailability(iso(TUE, 15), iso(TUE, 17)), false);
});

test("bookings that hold their slot block it, except the one being moved", async () => {
  sb = createFakeSupabase({ bookings: [{ id: "bk", status: "pending", scheduled_start: iso(TUE, 9), scheduled_end: iso(TUE, 11) }] });
  assert.equal(await checkAvailability(iso(TUE, 10), iso(TUE, 12)), false);
  assert.equal(await checkAvailability(iso(TUE, 10), iso(TUE, 12), { excludeBookingId: "bk" }), true);
  assert.equal(await checkAvailability("garbage", iso(TUE, 12)), false);
});

// ---------- validateBookingSlot ----------

const slot = (start, extra = {}) => validateBookingSlot(sb, { start, durationMinutes: 120, serviceAddress: "9 Job St, Kinderhook, NY", ...extra });

test("8:00 AM on an empty day passes (the calendar offers it)", async () => {
  travel = () => 25;
  assert.equal((await slot(at(TUE, 8))).ok, true);
});

test("a normal weekday slot passes and reports the drive-in time", async () => {
  const r = await slot(at(TUE, 9));
  assert.equal(r.ok, true);
  assert.equal(r.end.toISOString(), iso(TUE, 11));
  assert.equal(r.travelMinutes, 20);
});

test("weekend, past, after-hours and far-future slots are refused", async () => {
  assert.equal((await slot(at(SAT, 9))).ok, false);
  assert.equal((await slot(new Date(Date.now() - 3600000))).ok, false);
  assert.equal((await slot(at(TUE, 17))).ok, false); // would end at 7 PM
  assert.equal((await slot(at(TUE, 6))).ok, false);
  const far = dayString(400);
  assert.equal((await slot(at(far, 9))).ok, false);
});

test("a slot stranding a gap under 120 minutes before the next job is refused", async () => {
  sb = createFakeSupabase({ bookings: [{ id: "x", status: "confirmed", scheduled_start: iso(TUE, 14), scheduled_end: iso(TUE, 16), service_address: "5 Other St, Chatham, NY" }] });
  const r = await slot(at(TUE, 10, 30)); // ends 12:30, leaving 90 minutes
  assert.equal(r.ok, false);
  assert.match(r.message, /gap/);
});

test("the crew must be able to drive on to the next job in time", async () => {
  // Next job starts right when this one ends (no stranded gap), so only the drive decides.
  sb = createFakeSupabase({ bookings: [{ id: "x", status: "confirmed", scheduled_start: iso(TUE, 11), scheduled_end: iso(TUE, 13), service_address: "5 Other St, Chatham, NY" }] });
  travel = (o, d) => (d.startsWith("5 Other") ? 30 : 20);
  const r = await slot(at(TUE, 9));
  assert.equal(r.ok, false);
  // With two hours between them, a 30-minute drive is fine.
  sb = createFakeSupabase({ bookings: [{ id: "x", status: "confirmed", scheduled_start: iso(TUE, 13), scheduled_end: iso(TUE, 15), service_address: "5 Other St, Chatham, NY" }] });
  assert.equal((await slot(at(TUE, 9))).ok, true);
});

test("an evening personal event right after closing doesn't cancel the last slot", async () => {
  calEvents = [{ id: "dinner", start: { dateTime: iso(TUE, 18) }, end: { dateTime: iso(TUE, 19) }, location: "12 Restaurant Row, Hudson, NY" }];
  travel = () => 30;
  assert.equal((await slot(at(TUE, 16))).ok, true); // 4-6 PM
});

test("an address over 60 minutes away is refused; a routing failure is a 400", async () => {
  travel = () => 75;
  const far = await slot(at(TUE, 10));
  assert.equal(far.ok, false);
  assert.equal(far.statusCode, 409);
  travel = () => { throw new Error("Routing failed"); };
  const broken = await slot(at(TUE, 10));
  assert.equal(broken.statusCode, 400);
});

// ---------- createBookingCore ----------

const coreBody = (extra = {}) => ({
  customer_id: "c1",
  vehicle_id: "v1",
  service_variant_id: "sv1",
  service_address: "9 Job St, Kinderhook, NY",
  scheduled_start: iso(TUE, 9),
  scheduled_end: iso(TUE, 9, 10), // the browser claims a 10-minute job
  ...extra
});

test("the job length comes from the service, not the browser's end time", async () => {
  const r = await createBookingCore({ body: coreBody() });
  assert.equal(r.ok, true);
  const b = await row("bookings", r.bookingId);
  assert.equal(b.scheduled_end, iso(TUE, 11));
  assert.equal(b.travel_minutes, 20);
});

test("a booking on a closed day is refused before anything is written", async () => {
  const r = await createBookingCore({ body: coreBody({ scheduled_start: iso(SAT, 9), scheduled_end: iso(SAT, 11) }) });
  assert.equal(r.ok, false);
  assert.equal(r.statusCode, 409);
  assert.equal((await sb.from("bookings").select("*")).data.length, 0);
});

test("a booking with no end time is fine now (the server works it out)", async () => {
  const r = await createBookingCore({ body: coreBody({ scheduled_end: undefined }) });
  assert.equal(r.ok, true);
});

test("admin manual time stays exempt: a Saturday 7 PM job keeps the admin's end time", async () => {
  const r = await createBookingCore({
    body: coreBody({ scheduled_start: iso(SAT, 19), scheduled_end: iso(SAT, 20, 30) }),
    allowAvailabilityOverride: true,
    status: "confirmed"
  });
  assert.equal(r.ok, true);
  const b = await row("bookings", r.bookingId);
  assert.equal(b.scheduled_end, iso(SAT, 20, 30));
});

// ---------- customer reschedule / cancel status guards ----------

const futureBooking = (status) => ({
  id: "bk1", manage_token: "tok", status, customer_id: "c1", service_variant_id: "sv1",
  scheduled_start: iso(TUE, 9), scheduled_end: iso(TUE, 11), google_event_id: null
});

for (const status of ["cancelled", "denied", "completed", "no_show"]) {
  test(`a ${status} booking can't be revived through the reschedule link`, async () => {
    sb = createFakeSupabase({ bookings: [futureBooking(status)], customers: [{ id: "c1", full_name: "A", email: "a@example.com" }] });
    const r = await call(customerReschedule, { body: { token: "tok" } });
    assert.equal(r.statusCode, 409);
    assert.equal(r.body.code, "NOT_RESCHEDULABLE");
    assert.equal((await row("bookings", "bk1")).status, status);
  });
}

test("a pending booking can still ask for a reschedule link", async () => {
  sb = createFakeSupabase({ bookings: [futureBooking("pending")], customers: [{ id: "c1", full_name: "A", email: "a@example.com" }], service_variants: [{ ...VARIANT }] });
  const r = await call(customerReschedule, { body: { token: "tok" } });
  assert.equal(r.statusCode, 200);
  assert.equal((await row("bookings", "bk1")).status, "reschedule_requested");
});

for (const status of ["denied", "completed", "no_show"]) {
  test(`a ${status} booking can't be cancelled online`, async () => {
    sb = createFakeSupabase({ bookings: [futureBooking(status)] });
    const r = await call(customerCancel, { body: { token: "tok" } });
    assert.equal(r.statusCode, 409);
    assert.equal((await row("bookings", "bk1")).status, status);
  });
}

test("a confirmed booking can still be cancelled online", async () => {
  sb = createFakeSupabase({ bookings: [futureBooking("confirmed")] });
  const r = await call(customerCancel, { body: { token: "tok" } });
  assert.equal(r.statusCode, 200);
  assert.equal((await row("bookings", "bk1")).status, "cancelled");
});

// ---------- create-subscription ----------

test("plan category comes from the booked service, not the request", async () => {
  sb = createFakeSupabase({
    bookings: [{ id: "act", manage_token: "tok", customer_id: "c1", vehicle_id: "v1", service_variant_id: "sv1", status: "pending" }],
    service_variants: [{ ...VARIANT }],
    subscriptions: []
  });
  const r = await call(createSubscription, {
    body: { customer_id: "c1", vehicle_id: "v1", service_variant_id: "sv1", default_address: "9 Job St", frequency: "monthly", activation_booking_id: "act", manage_token: "tok", subscription_category: "exterior" }
  });
  assert.equal(r.statusCode, 200);
  const sub = (await sb.from("subscriptions").select("*")).data[0];
  assert.equal(sub.subscription_category, "combined");
});

// ---------- admin reschedule ----------

test("admin reschedule warns on a calendar clash and goes ahead when forced", async () => {
  sb = createFakeSupabase({
    bookings: [{ id: "bk1", status: "pending", service_variant_id: "sv1", scheduled_start: iso(TUE, 9), scheduled_end: iso(TUE, 11), add_ons_minutes: 0, google_event_id: null }],
    service_variants: [{ ...VARIANT }]
  });
  calEvents = [{ id: "dentist", start: { dateTime: iso(TUE, 14) }, end: { dateTime: iso(TUE, 15) } }];
  const clash = await call(adminReschedule, { body: { booking_id: "bk1", scheduled_start: iso(TUE, 13) } });
  assert.equal(clash.statusCode, 409);
  assert.equal(clash.body.conflict, true);
  assert.equal((await row("bookings", "bk1")).scheduled_start, iso(TUE, 9));

  const forced = await call(adminReschedule, { body: { booking_id: "bk1", scheduled_start: iso(TUE, 13), force: true } });
  assert.equal(forced.statusCode, 200);
  assert.equal((await row("bookings", "bk1")).scheduled_start, iso(TUE, 13));
});

test("admin reschedule of a confirmed job doesn't clash with its own calendar event", async () => {
  sb = createFakeSupabase({
    bookings: [{ id: "bk1", status: "confirmed", service_variant_id: "sv1", scheduled_start: iso(TUE, 9), scheduled_end: iso(TUE, 11), add_ons_minutes: 0, google_event_id: "own" }],
    service_variants: [{ ...VARIANT }]
  });
  calEvents = [{ id: "own", start: { dateTime: iso(TUE, 9) }, end: { dateTime: iso(TUE, 11) } }];
  const r = await call(adminReschedule, { body: { booking_id: "bk1", scheduled_start: iso(TUE, 10) } });
  assert.equal(r.statusCode, 200);
});

// ---------- get-availability input checks ----------

for (const day of [undefined, "2026-13-45", "tomorrow"]) {
  test(`get-availability answers 400, not 500, for day=${day}`, async () => {
    const r = res();
    await getAvailability({ method: "GET", query: { day, duration_minutes: "120" } }, r);
    assert.equal(r.statusCode, 400);
  });
}

test("get-availability refuses a giant address before calling Maps", async () => {
  const r = res();
  await getAvailability({ method: "GET", query: { day: TUE, duration_minutes: "120", service_address: "x".repeat(1000) } }, r);
  assert.equal(r.statusCode, 400);
  assert.equal(travelCalls.length, 0);
});
