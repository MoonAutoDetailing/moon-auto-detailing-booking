// Crew employees can find a customer to book, but can't page through the whole customer list.
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeSupabase } from "./fakeSupabase.js";

process.env.SUPABASE_URL ||= "http://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-key";

let role;
let orCalls;
let limitUsed;
const customers = Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, full_name: `Smith ${i}`, email: `s${i}@example.com`, phone: "5185550100" }));

// Minimal client: records the filter and limit, returns the first N customers.
const client = {
  from: () => {
    const q = {
      select: () => q,
      or: (f) => { orCalls.push(f); return q; },
      order: () => q,
      limit: (n) => { limitUsed = n; return Promise.resolve({ data: customers.slice(0, n), error: null }); },
    };
    return q;
  },
};
mock.module("@supabase/supabase-js", { namedExports: { createClient: () => client } });
mock.module("../api/_verifyAdmin.js", {
  defaultExport: async () => ({ ok: true, admin: { id: "m1", role: "manager" } }),
  namedExports: { verifyBookingStaff: async () => ({ ok: true, admin: { id: `staff-${role}`, name: "X", role } }) },
});

const { default: handler } = await import("../api/_handlers/admin-search-customers.js");

beforeEach(() => { orCalls = []; limitUsed = null; });

async function search(q) {
  const res = { statusCode: 0, body: null, headers: {} };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.setHeader = (k, v) => { res.headers[k] = v; };
  await handler({ method: "GET", query: { q }, headers: { "x-forwarded-for": "198.51.100.1" } }, res);
  return res;
}

test("employees need 3+ characters and get at most 10 matches", async () => {
  role = "employee";
  const short = await search("sm");
  assert.equal(short.statusCode, 200);
  assert.deepEqual(short.body.customers, []);
  assert.equal(orCalls.length, 0);
  const ok = await search("smi");
  assert.equal(ok.body.customers.length, 10);
  assert.equal(limitUsed, 10);
});

test("owners and managers keep the full search", async () => {
  role = "manager";
  const r = await search("sm");
  assert.equal(r.body.customers.length, 20);
  assert.equal(limitUsed, 20);
});
