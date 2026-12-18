// Security S2: the public booking page no longer touches customers/vehicles from the browser.
// /api/create-booking finds or creates the customer and adds the vehicle server-side, never
// trusts ids from the browser, and never overwrites an existing customer's details.
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeSupabase } from "./fakeSupabase.js";

process.env.SUPABASE_URL ||= "http://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-key";

let sb;
let coreCalls;
let coreResult;

mock.module("@supabase/supabase-js", { namedExports: { createClient: () => sb } });
mock.module("../api/_seasonStatus.js", { namedExports: { isSeasonClosed: () => false, SEASON_CLOSED_MESSAGE: "closed", parseSeasonFile: () => false } });
mock.module("../api/_createBookingCore.js", {
  namedExports: {
    createBookingCore: async (args) => { coreCalls.push(args); return coreResult(args); },
  },
});
mock.module("../api/_email/sendBookingCreatedEmail.js", { namedExports: { sendBookingCreatedEmailCore: async () => {} } });
mock.module("../api/_email/sendAdminNewBookingAlertEmail.js", { namedExports: { sendAdminNewBookingAlertEmailCore: async () => {} } });

const { default: handler } = await import("../api/_handlers/create-booking.js");

let ip = 0;
function call(body) {
  const res = { statusCode: 0, body: null, headers: {} };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.end = () => res;
  res.setHeader = (k, v) => { res.headers[k] = v; };
  return Promise.resolve(handler({ method: "POST", body, headers: { "x-forwarded-for": `198.51.100.${++ip}` } }, res)).then(() => res);
}

const booking = (extra = {}) => ({
  scheduled_start: "2027-04-06T14:00:00.000Z",
  scheduled_end: "2027-04-06T16:00:00.000Z",
  service_address: "1 Main St, Albany, NY",
  service_variant_id: "sv1",
  customer: { full_name: "New Person", email: "new@example.com", phone: "5185550100", address: "1 Main St, Albany, NY" },
  vehicle: { vehicle_size: "midsized", vehicle_year: 2020, vehicle_make: "Toyota", vehicle_model: "RAV4", license_plate: "ABC123" },
  ...extra,
});

beforeEach(() => {
  coreCalls = [];
  coreResult = () => ({ ok: true, booking: { id: "bk-new", manage_token: "tok-new" } });
  sb = createFakeSupabase({
    customers: [{ id: "c-existing", full_name: "Real Owner", email: "owner@example.com", phone: "5185550199", address: "9 Real Rd" }],
    vehicles: [],
  });
});

const rows = async (t) => (await sb.from(t).select("*")).data;

test("new email: creates the customer and vehicle, passes their ids to the booking", async () => {
  const res = await call(booking());
  assert.equal(res.statusCode, 200);
  const customers = await rows("customers");
  const created = customers.find((c) => c.email === "new@example.com");
  assert.ok(created);
  assert.equal(created.full_name, "New Person");
  const vehicles = await rows("vehicles");
  assert.equal(vehicles.length, 1);
  assert.equal(vehicles[0].customer_id, created.id);
  assert.equal(vehicles[0].vehicle_size, "midsized");
  assert.equal(coreCalls[0].body.customer_id, created.id);
  assert.equal(coreCalls[0].body.vehicle_id, vehicles[0].id);
  assert.equal("customer" in coreCalls[0].body, false);
  assert.equal(res.body.customer_id, created.id);
  assert.equal(res.body.vehicle_id, vehicles[0].id);
  assert.equal(res.body.manage_token, "tok-new");
});

test("existing email: reuses the customer and never overwrites their saved details", async () => {
  const res = await call(booking({ customer: { full_name: "Impostor", email: "owner@example.com", phone: "000", address: "Evil St" } }));
  assert.equal(res.statusCode, 200);
  const customers = await rows("customers");
  assert.equal(customers.length, 1);
  assert.deepEqual(
    { n: customers[0].full_name, p: customers[0].phone, a: customers[0].address },
    { n: "Real Owner", p: "5185550199", a: "9 Real Rd" }
  );
  assert.equal(coreCalls[0].body.customer_id, "c-existing");
  // The response gives back only the id for the email the caller typed, not the saved details.
  assert.equal(JSON.stringify(res.body).includes("5185550199"), false);
  assert.equal(JSON.stringify(res.body).includes("9 Real Rd"), false);
});

test("ids sent by the browser are ignored", async () => {
  const res = await call(booking({ customer_id: "c-existing", vehicle_id: "someone-elses-vehicle" }));
  assert.equal(res.statusCode, 200);
  assert.notEqual(coreCalls[0].body.customer_id, "c-existing");
  assert.notEqual(coreCalls[0].body.vehicle_id, "someone-elses-vehicle");
});

test("bad or missing details are rejected before anything is written", async () => {
  const cases = [
    booking({ customer: undefined }),
    booking({ vehicle: undefined }),
    booking({ customer: { full_name: "", email: "a@b.co", address: "x" } }),
    booking({ customer: { full_name: "A", email: "not-an-email", address: "x" } }),
    booking({ customer: { full_name: "A", email: "a@b.co", address: "" } }),
    booking({ customer: { full_name: "A".repeat(500), email: "a@b.co", address: "x" } }),
    booking({ vehicle: { vehicle_size: "tank" } }),
    booking({ vehicle: { vehicle_size: "compact", vehicle_year: 1492 } }),
    booking({ vehicle: { vehicle_size: "compact", license_plate: "P".repeat(50) } }),
  ];
  for (const body of cases) {
    const res = await call(body);
    assert.equal(res.statusCode, 400, JSON.stringify(body).slice(0, 120));
    assert.equal(res.body.ok, false);
  }
  assert.equal((await rows("customers")).length, 1);
  assert.equal((await rows("vehicles")).length, 0);
  assert.equal(coreCalls.length, 0);
});

test("a refused booking (e.g. slot taken) still returns the core's status and message", async () => {
  coreResult = () => ({ ok: false, statusCode: 409, body: { ok: false, message: "That time was just booked." } });
  const res = await call(booking());
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.message, "That time was just booked.");
});
