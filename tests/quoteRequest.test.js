// Paint Correction quote form: emails Darren, and quietly drops bot posts.
import { test, mock } from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL ||= "http://fake";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "fake";
process.env.RESEND_API_KEY ||= "re_test";

const sent = [];
mock.module("../api/_sendEmail.js", { namedExports: { sendBookingEmail: async (m) => { sent.push(m); return { success: true, id: "x" }; } } });
let allowed = true;
mock.module("../api/_rateLimit.js", { namedExports: { rateLimit: async () => ({ allowed, retryAfterSeconds: 60 }) } });

const { default: handler } = await import("../api/_handlers/quote-request.js");

function call(body, method = "POST") {
  const req = { method, headers: { accept: "application/json", "content-type": "application/json" }, body };
  const out = { status: 200, json: null };
  const res = { status(s) { out.status = s; return this; }, json(j) { out.json = j; return this; }, setHeader() {}, send() { return this; }, end() { return this; } };
  return handler(req, res).then(() => out);
}
const good = { name: "Pat <b>", email: "pat@example.com", phone: "5185550100", address: "1 Main St", preferred: "Friday 9am", details: "SUV\nswirls", website: "", t: "8000" };

test("a filled-in form emails moonautodetailing@gmail.com with the fields escaped", async () => {
  sent.length = 0;
  const r = await call(good);
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "moonautodetailing@gmail.com");
  assert.match(sent[0].html, /Pat &lt;b&gt;/);
  assert.match(sent[0].html, /SUV<br\/>swirls/);
});

test("honeypot or too-fast posts look fine to the bot but send nothing", async () => {
  sent.length = 0;
  assert.equal((await call({ ...good, website: "spam.example" })).json.ok, true);
  assert.equal((await call({ ...good, t: "500" })).json.ok, true);
  assert.equal(sent.length, 0);
});

test("missing fields, a bad email, GET and rate limits are refused", async () => {
  sent.length = 0;
  assert.equal((await call({ ...good, address: "" })).status, 400);
  assert.equal((await call({ ...good, email: "nope" })).status, 400);
  assert.equal((await call(good, "GET")).status, 405);
  allowed = false;
  assert.equal((await call(good)).status, 429);
  allowed = true;
  assert.equal(sent.length, 0);
});
