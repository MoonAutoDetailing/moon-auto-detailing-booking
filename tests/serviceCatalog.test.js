// The booking page reads services through /api/get-service-variants (no Supabase key in the browser).
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createFakeSupabase } from "./fakeSupabase.js";

process.env.SUPABASE_URL ||= "http://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-key";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const sb = createFakeSupabase({
  service_variants: [
    { id: A, vehicle_size: "midsized", price: 320, duration_minutes: 120, active: true, service: { category: "Combined Package", level: 1 } },
    { id: B, vehicle_size: "midsized", price: 999, duration_minutes: 60, active: false, service: { category: "Old", level: 1 } },
  ],
});
mock.module("@supabase/supabase-js", { namedExports: { createClient: () => sb } });
const { default: handler } = await import("../api/_handlers/get-service-variants.js");

async function get(query = {}) {
  const res = { statusCode: 0, body: null, headers: {} };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.setHeader = (k, v) => { res.headers[k] = v; };
  await handler({ method: "GET", query, headers: { "x-forwarded-for": "198.51.100.3" } }, res);
  return res;
}

test("lists active services only", async () => {
  const r = await get();
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.body.variants.map((v) => v.id), [A]);
});

test("one service by id, even if no longer offered (reschedule links)", async () => {
  assert.equal((await get({ id: B })).body.variant.price, 999);
  assert.equal((await get({ id: "nope" })).statusCode, 400);
  assert.equal((await get({ id: "33333333-3333-4333-8333-333333333333" })).statusCode, 404);
});
