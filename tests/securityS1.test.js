// Security S1: shared-password login is rate limited and timing-safe; the preview owner bypass
// is gone. Since S6 the shared password is retired (off by default), so these tests run it in
// its emergency mode, LEGACY_ADMIN_LOGIN=on.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

process.env.SUPABASE_URL ||= "http://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-key";
process.env.ADMIN_PASSWORD = "correct horse battery staple";
process.env.SESSION_SECRET = "s1-test-secret";
process.env.LEGACY_ADMIN_LOGIN = "on";

const { default: login } = await import("../api/_handlers/admin-login.js");
const { default: verifyAdmin } = await import("../api/_verifyAdmin.js");

let ipCounter = 0;
function call(body, ip) {
  const res = { statusCode: 0, body: null, headers: {} };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.setHeader = (k, v) => { res.headers[k] = v; };
  const req = { method: "POST", body, headers: { "x-forwarded-for": ip || `10.0.0.${++ipCounter}` } };
  return Promise.resolve(login(req, res)).then(() => res);
}

test("right password gets a token that verifyAdmin accepts as owner", async () => {
  const res = await call({ password: "correct horse battery staple" });
  assert.equal(res.statusCode, 200);
  const out = await verifyAdmin({ url: "/api/x", headers: { host: "h", "x-admin-session": res.body.token } });
  assert.equal(out.ok, true);
  assert.equal(out.admin.role, "owner");
});

test("wrong or missing password is refused", async () => {
  assert.equal((await call({ password: "wrong" })).statusCode, 401);
  assert.equal((await call({ password: "correct horse battery stapl" })).statusCode, 401);
  assert.equal((await call({})).statusCode, 400);
});

test("11th attempt from one address in 15 minutes is blocked, even with the right password", async () => {
  const ip = "203.0.113.9";
  for (let i = 0; i < 10; i++) assert.equal((await call({ password: "nope" }, ip)).statusCode, 401);
  const blocked = await call({ password: "correct horse battery staple" }, ip);
  assert.equal(blocked.statusCode, 429);
  assert.ok(Number(blocked.headers["Retry-After"]) > 0);
  assert.equal((await call({ password: "correct horse battery staple" }, "203.0.113.10")).statusCode, 200);
});

test("by default (setting unset) the shared password is retired: 410 and no token", async () => {
  delete process.env.LEGACY_ADMIN_LOGIN;
  try {
    const res = await call({ password: "correct horse battery staple" });
    assert.equal(res.statusCode, 410);
    assert.equal(res.body.token, undefined);
  } finally {
    process.env.LEGACY_ADMIN_LOGIN = "on";
  }
});

test("tampered or wrong-length signatures are rejected", async () => {
  const exp = String(Date.now() + 60000);
  const good = crypto.createHmac("sha256", "s1-test-secret").update(exp).digest("hex");
  const bad = good.slice(0, -1) + (good.endsWith("0") ? "1" : "0");
  for (const tok of [`${exp}.${bad}`, `${exp}.${good.slice(0, 10)}`, `${exp}.`]) {
    await assert.rejects(verifyAdmin({ url: "/api/x", headers: { host: "h", "x-admin-session": tok } }));
  }
});

test("preview bypass param no longer grants access on non-production", async () => {
  const saved = { env: process.env.VERCEL_ENV, bypass: process.env.VERCEL_PROTECTION_BYPASS };
  process.env.VERCEL_ENV = "preview";
  process.env.VERCEL_PROTECTION_BYPASS = "bypass-secret";
  try {
    await assert.rejects(
      verifyAdmin({ url: "/api/admin-bookings?x-vercel-protection-bypass=bypass-secret", headers: { host: "h" } }),
      /Missing admin session/
    );
  } finally {
    process.env.VERCEL_ENV = saved.env;
    process.env.VERCEL_PROTECTION_BYPASS = saved.bypass;
    if (saved.env === undefined) delete process.env.VERCEL_ENV;
    if (saved.bypass === undefined) delete process.env.VERCEL_PROTECTION_BYPASS;
  }
});
