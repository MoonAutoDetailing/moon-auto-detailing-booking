// Security S4: every customer-entered value is escaped before it goes into an email, so a
// name or address like `<a href="https://evil">…</a>` shows as text, never as a live link.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createFakeSupabase } from "./fakeSupabase.js";

process.env.SUPABASE_URL ||= "http://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-key";
process.env.PUBLIC_BASE_URL ||= "https://moonautodetailingbooking.com";

const EVIL = '<a href="https://evil.example">Verify payment</a>';
const sent = [];

const customer = { full_name: `${EVIL} Smith`, email: "victim@example.com", phone: `<img src=x>555`, address: EVIL };
const vehicles = { vehicle_year: "<b>2020</b>", vehicle_make: EVIL, vehicle_model: "<script>x</script>", vehicle_size: "midsized", license_plate: EVIL };
const service_variants = { price: 200, services: { category: "Combined Package", level: 2 } };
const booking = {
  id: "bk1", manage_token: "tok", status: "pending",
  scheduled_start: "2027-04-06T14:00:00.000Z", scheduled_end: "2027-04-06T16:00:00.000Z",
  service_address: EVIL, customer_notes: `line1\n${EVIL}`,
  base_price: 200, travel_fee: 0, total_price: 180, discount_code: `<i>CODE</i>`, discount_percent: 10, discount_amount: 20,
  customers: customer, vehicles, service_variants, service_variant: { service: service_variants.services }, booking_add_ons: [],
};
const sb = createFakeSupabase({
  bookings: [booking],
  subscriptions: [{ id: "sub1", frequency: "monthly", activation_booking_id: "bk1", customers: customer, vehicles, service_variants, customer_id: "c1" }],
});

mock.module("@supabase/supabase-js", { namedExports: { createClient: () => sb } });
mock.module("../api/_sendEmail.js", {
  namedExports: { sendBookingEmail: async (m) => { sent.push(m); return { success: true }; } },
});

const load = (name) => import(`../api/_email/${name}.js`);

function assertNoLiveHtml(html, label) {
  assert.ok(!html.includes(EVIL), `${label}: raw link from customer data reached the email`);
  assert.ok(!/<script>|<img src=x>|<b>2020<\/b>|<i>CODE<\/i>/.test(html), `${label}: raw tag from customer data reached the email`);
}

const byId = [
  ["sendBookingCreatedEmail", "sendBookingCreatedEmailCore"],
  ["sendAdminNewBookingAlertEmail", "sendAdminNewBookingAlertEmailCore"],
  ["sendBookingCancelledEmail", "sendBookingCancelledEmailCore"],
  ["sendBookingCompletedEmail", "sendBookingCompletedEmailCore"],
  ["sendBookingReminder48Email", "sendBookingReminder48EmailCore"],
  ["sendBookingReminder8Email", "sendBookingReminder8EmailCore"],
  ["sendBookingRescheduledEmail", "sendBookingRescheduledEmailCore"],
  ["sendBookingDeniedEmail", "sendBookingDeniedEmailCore"],
];

for (const [file, fn] of byId) {
  test(`${file} escapes customer fields`, async () => {
    const mod = await load(file);
    sent.length = 0;
    try { await mod[fn]("bk1"); } catch (e) { /* some templates throw after sending; we only need the html */ }
    assert.ok(sent.length >= 1, `${file} sent nothing`);
    assertNoLiveHtml(sent[0].html, file);
  });
}

test("admin alert keeps the customer's notes readable (escaped, line breaks kept)", async () => {
  const mod = await load("sendAdminNewBookingAlertEmail");
  sent.length = 0;
  await mod.sendAdminNewBookingAlertEmailCore("bk1");
  assert.match(sent[0].html, /line1<br>&lt;a href=/);
});

test("confirmed, reschedule-link and reschedule-submitted emails escape what they are given", async () => {
  const confirmed = await load("sendBookingConfirmedEmail");
  const link = await load("sendRescheduleLinkEmail");
  const submitted = await load("sendRescheduleSubmittedEmail");
  sent.length = 0;
  const common = { email: "victim@example.com", serviceLabel: EVIL, price: 200, basePrice: 200, travelFee: 0, totalPrice: 200, manageToken: "tok" };
  await confirmed.sendBookingConfirmedEmailCore({ ...common, fullName: EVIL, address: EVIL, startTime: booking.scheduled_start, endTime: booking.scheduled_end, scheduledStart: booking.scheduled_start, scheduledEnd: booking.scheduled_end });
  await link.sendRescheduleLinkEmailCore({ ...common, fullName: EVIL, rescheduleToken: "tok" });
  await submitted.sendRescheduleSubmittedEmailCore({ ...common, fullName: EVIL, newStart: booking.scheduled_start, newEnd: booking.scheduled_end });
  assert.equal(sent.length, 3);
  for (const m of sent) assertNoLiveHtml(m.html, m.subject);
});

test("the shared esc() escapes quotes too, so values are safe inside attributes", async () => {
  const { esc } = await load("_shared");
  assert.equal(esc(`"x" & 'y' <z>`), "&quot;x&quot; &amp; &#39;y&#39; &lt;z&gt;");
  assert.equal(esc(null), "");
});
