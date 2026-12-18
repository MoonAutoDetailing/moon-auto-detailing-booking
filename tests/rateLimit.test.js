// Security S5: rate limits are counted in Postgres (rate_limit_hit), so they hold across
// serverless instances and cold starts; per-account limits hold across IPs; raw IPs and
// emails are never stored; a database failure falls back to the in-memory limiter.
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL ||= "http://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-key";

// Fake rate_limit_hit: a shared table, like the real function (fixed window).
let table;
let rpcCalls;
let rpcFails;
const fakeClient = {
  rpc: async (name, { p_key, p_limit, p_window_seconds }) => {
    rpcCalls.push({ name, p_key });
    if (rpcFails) return { data: null, error: { message: "db down" } };
    const now = Date.now();
    const row = table.get(p_key);
    if (!row || row.start + p_window_seconds * 1000 <= now) table.set(p_key, { start: now, count: 1 });
    else row.count += 1;
    const r = table.get(p_key);
    return { data: [{ allowed: r.count <= p_limit, hit_count: r.count, retry_after_seconds: Math.ceil((r.start + p_window_seconds * 1000 - now) / 1000) }], error: null };
  }
};
mock.module("@supabase/supabase-js", { namedExports: { createClient: () => fakeClient } });

const { rateLimit, rateLimitAll, refuseIfLimited } = await import("../api/_rateLimit.js");

beforeEach(() => {
  table = new Map();
  rpcCalls = [];
  rpcFails = false;
});

const req = (ip) => ({ headers: { "x-forwarded-for": `${ip}, 10.0.0.1` } });
let uniq = 0;
const key = () => `t${++uniq}`;

test("the database count decides, so a fresh instance can't reset it", async () => {
  const k = key();
  // Learn the stored key for this caller, then pretend other instances already used 5 hits.
  await rateLimit(req("198.51.100.7"), { key: k, limit: 5, windowMs: 60000 });
  const storedKey = rpcCalls[0].p_key;
  table.set(storedKey, { start: Date.now(), count: 5 });
  // This instance's memory has only one hit, but the shared count says no.
  const r = await rateLimit(req("198.51.100.7"), { key: k, limit: 5, windowMs: 60000 });
  assert.equal(r.allowed, false);
  assert.ok(r.retryAfterSeconds >= 1);
});

test("keys are hashed: no raw IP or email reaches the database", async () => {
  await rateLimit(req("203.0.113.9"), { key: "login", limit: 5, windowMs: 60000 });
  await rateLimit(req("203.0.113.9"), { key: "login-account", id: "Owner@Example.com", limit: 5, windowMs: 60000 });
  for (const c of rpcCalls) {
    assert.ok(!c.p_key.includes("203.0.113.9"));
    assert.ok(!c.p_key.toLowerCase().includes("example.com"));
    assert.match(c.p_key, /^[a-z-]+:[0-9a-f]{32}$/);
  }
});

test("a per-account limit holds across different IPs", async () => {
  const k = key();
  let last;
  for (let i = 0; i < 4; i++) last = await rateLimit(req(`192.0.2.${i}`), { key: k, id: "crew@example.com", limit: 3, windowMs: 60000 });
  assert.equal(last.allowed, false);
});

test("email case doesn't give a second allowance", async () => {
  const k = key();
  await rateLimit(req("192.0.2.50"), { key: k, id: "A@Example.com", limit: 1, windowMs: 60000 });
  const r = await rateLimit(req("192.0.2.51"), { key: k, id: "a@example.com", limit: 1, windowMs: 60000 });
  assert.equal(r.allowed, false);
});

test("if the database is down, the in-memory limiter still applies", async () => {
  rpcFails = true;
  const k = key();
  const results = [];
  for (let i = 0; i < 3; i++) results.push((await rateLimit(req("192.0.2.99"), { key: k, limit: 2, windowMs: 60000 })).allowed);
  assert.deepEqual(results, [true, true, false]);
});

test("rateLimitAll stops at the first limit that says no", async () => {
  const a = key(), b = key();
  const limits = [{ key: a, limit: 10, windowMs: 60000 }, { key: b, id: "x@example.com", limit: 1, windowMs: 60000 }];
  assert.equal((await rateLimitAll(req("192.0.2.70"), limits)).allowed, true);
  assert.equal((await rateLimitAll(req("192.0.2.71"), limits)).allowed, false);
});

test("refuseIfLimited sends a 429 with Retry-After", () => {
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  assert.equal(refuseIfLimited(res, { allowed: true }), false);
  assert.equal(refuseIfLimited(res, { allowed: false, retryAfterSeconds: 42 }), true);
  assert.equal(res.code, 429);
  assert.equal(res.headers["Retry-After"], "42");
});
