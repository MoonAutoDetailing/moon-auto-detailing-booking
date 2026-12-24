// IMP-071: what a manager may approve alone. Up to 40% off the detail (never add-ons), by code
// or by custom price; employees' purchases up to $200. Checked through the real handlers.
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeSupabase } from "./fakeSupabase.js";

process.env.SESSION_SECRET ||= "test-secret";
process.env.SUPABASE_URL ||= "http://fake";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "fake";

const staff = [
  { id: "own", full_name: "Owner", role: "owner", active: true },
  { id: "mgr", full_name: "Manager", role: "manager", active: true },
  { id: "emp", full_name: "Employee", role: "employee", active: true },
];
const addOn = {
  id: "a1", key: "undercarriage", name: "Undercarriage", side: "exterior", pricing_type: "flat", unit_price: 20,
  price_compact: null, price_midsized: null, price_oversized: null, max_quantity: 12, sections: [],
  eligible_services: [], active: false, sort_order: 1,
};
let sb;
let coreCalls;
const sbProxy = new Proxy({}, { get: (_t, k) => (typeof sb[k] === "function" ? sb[k].bind(sb) : sb[k]) });
mock.module("@supabase/supabase-js", { namedExports: { createClient: () => sbProxy } });
mock.module("../api/_createBookingCore.js", {
  namedExports: { createBookingCore: async (o) => { coreCalls.push(o); return { ok: true, booking: { id: "b1", manage_token: "t" } }; } },
});
mock.module("../api/_confirmBookingCore.js", { namedExports: { confirmBookingCore: async () => ({ ok: true }) } });
mock.module("../api/_customerAddresses.js", { namedExports: { rememberCustomerAddress: async () => {} } });
mock.module("../api/_crmWorkflow.js", { namedExports: { reconcileCustomerLifecycle: async () => {}, syncCrmProfileStage: async () => {} } });
mock.module("../api/_email/sendBookingCreatedEmail.js", { namedExports: { sendBookingCreatedEmailCore: async () => {} } });

const { signStaffToken } = await import("../api/_staffAuth.js");
const { default: createCode } = await import("../api/_handlers/admin-discount-codes-create.js");
const { default: validateCode } = await import("../api/_handlers/validate-discount-code.js");
const { default: createBooking } = await import("../api/_handlers/admin-create-booking.js");
const { default: saveAddOn } = await import("../api/_handlers/admin-add-ons.js");
const { default: reviewExpense } = await import("../api/_handlers/admin-expense-review.js");
const { applyDiscountToPricing } = await import("../lib/discount.js");

beforeEach(() => {
  coreCalls = [];
  sb = createFakeSupabase({
    staff,
    discount_codes: [],
    services: [],
    vehicles: [{ id: "v1", customer_id: "c1" }],
    service_variants: [{ id: "detail", price: 300 }, { id: "odd", price: 99.99 }, { id: "quote", price: 0 }],
    add_ons: [addOn],
    expenses: [
      { id: "e200", amount: 200, status: "pending", submitted_by_staff_id: "emp" },
      { id: "e201", amount: 200.01, status: "pending", submitted_by_staff_id: "emp" },
    ],
  });
});

async function call(handler, who, body, method = "POST") {
  const res = { statusCode: 0, body: null, setHeader() {}, end() { return res; } };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  const headers = who ? { "x-admin-session": signStaffToken(staff.find((s) => s.id === who)).token } : {};
  await handler({ method, body, headers, query: {}, url: "/api/x" }, res);
  return res;
}

const code = (percent_off) => ({ code: `C${percent_off}`, percent_off, starts_at: "2020-01-01T08:00", ends_at: "2099-01-01T08:00" });

test("discount codes: a manager stops at 40%, the owner doesn't, employees can't", async () => {
  assert.equal((await call(createCode, "mgr", code(40))).statusCode, 200);
  const over = await call(createCode, "mgr", code(40.01));
  assert.equal(over.statusCode, 403);
  assert.match(over.body.error, /up to 40%/);
  assert.equal((await call(createCode, "own", code(75))).statusCode, 200);
  assert.equal((await call(createCode, "emp", code(5))).statusCode, 401);
  assert.deepEqual((await sb.from("discount_codes").select("*")).data.map((d) => d.percent_off), [40, 75]);
});

test("the manual's example: $300 detail + $50 add-on at 40% is $120 off, $230 before other charges", async () => {
  const p = applyDiscountToPricing(300, 0, 40, 50);
  assert.deepEqual([p.discount_amount, p.total_price], [120, 230]);
  await call(createCode, "mgr", code(40));
  const preview = await call(validateCode, null, { code: "c40", base_price: 300, add_ons_total: 50, travel_fee: 20 });
  assert.deepEqual([preview.body.valid, preview.body.discount_amount, preview.body.total_price], [true, 120, 250]);
});

const book = (service_variant_id, custom_base_price) => ({
  customer_id: "c1", vehicle_id: "v1", service_variant_id, scheduled_start: "2027-01-05T15:00:00Z", service_address: "1 Main St",
  ...(custom_base_price == null ? {} : { custom_price_enabled: true, custom_base_price }),
});

test("custom price: below 40% off the list price needs the owner", async () => {
  assert.equal((await call(createBooking, "mgr", book("detail", 180))).statusCode, 200);
  assert.deepEqual(coreCalls.at(-1).adminPriceOverride, { base_price: 180 });
  coreCalls = [];
  const low = await call(createBooking, "mgr", book("detail", 179.99));
  assert.equal(low.statusCode, 403);
  assert.match(low.body.message, /\$180\.00/);
  assert.equal(coreCalls.length, 0); // nothing was booked
  assert.equal((await call(createBooking, "own", book("detail", 1))).statusCode, 200);
  // $99.99 less 40% is $59.994, so $60.00 is the lowest whole-cent price inside the limit.
  assert.equal((await call(createBooking, "mgr", book("odd", 59.99))).statusCode, 403);
  assert.equal((await call(createBooking, "mgr", book("odd", 60))).statusCode, 200);
});

test("custom quotes stay open to managers: higher prices, and any price on unpriced work", async () => {
  assert.equal((await call(createBooking, "mgr", book("detail", 900))).statusCode, 200);
  assert.equal((await call(createBooking, "mgr", book("quote", 45))).statusCode, 200);
  assert.equal((await call(createBooking, "mgr", book("detail"))).statusCode, 200);
});

test("add-on catalog: managers edit details, only the owner sets prices or adds one", async () => {
  const save = (who, over) => call(saveAddOn, who, { add_on: { ...addOn, ...over } });
  const ok = await save("mgr", { unit_price: "20.00", minutes_compact: 15, minutes_midsized: 15, minutes_oversized: 15 });
  assert.deepEqual([ok.statusCode, ok.body.add_on.minutes_compact], [200, 15]);
  assert.equal((await save("mgr", { unit_price: 1 })).statusCode, 403);
  assert.equal((await save("mgr", { pricing_type: "quote" })).statusCode, 403);
  assert.equal((await save("mgr", { id: undefined, name: "Cheap copy" })).statusCode, 403);
  assert.equal((await save("own", { unit_price: 25 })).statusCode, 200);
  assert.equal((await save("own", { id: "missing" })).statusCode, 404);
});

test("purchases: a manager approves up to $200 and can't edit past it; larger ones wait for the owner", async () => {
  const review = (who, id, over = {}) => call(reviewExpense, who, { id, status: "approved", ...over }, "PATCH");
  const list = async (who) => (await call(reviewExpense, who, null, "GET")).body.pending.map((e) => e.id);
  assert.deepEqual(await list("mgr"), ["e200"]);
  assert.deepEqual(await list("own"), ["e200", "e201"]);
  assert.equal((await review("mgr", "e201")).statusCode, 403);
  assert.equal((await review("mgr", "e201", { amount: 50 })).statusCode, 403); // can't edit it under the limit
  assert.equal((await review("mgr", "e200", { amount: 500 })).statusCode, 403);
  assert.equal((await review("mgr", "e200")).statusCode, 200);
  assert.equal((await review("own", "e201")).statusCode, 200);
});
