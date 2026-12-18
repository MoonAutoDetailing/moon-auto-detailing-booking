// Pay rate change emails: raise vs decrease wording, and admin-staff sends one only when the rate changes.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createFakeSupabase } from "./fakeSupabase.js";

process.env.RESEND_API_KEY ||= "test";
const sent = [];
let sendResult = { success: true, id: "e1" };
mock.module("../api/_sendEmail.js", {
  namedExports: { sendBookingEmail: async (msg) => { sent.push(msg); return sendResult; } },
});
mock.module("../api/_verifyAdmin.js", { defaultExport: async () => ({ ok: true, admin: { id: "owner-1", role: "owner" } }) });
mock.module("../api/_teamCoverage.js", { namedExports: { syncSafely: async () => {} } });

const { payRateChangeKind, renderPayRateEmail } = await import("../api/_email/sendPayRateChangeEmail.js");
const auth = await import("../api/_staffAuth.js");

test("kind: raise, decrease, or nothing", () => {
  assert.equal(payRateChangeKind(18, 20), "raise");
  assert.equal(payRateChangeKind("20.00", 18.5), "decrease");
  assert.equal(payRateChangeKind(20, "20.00"), null);
  assert.equal(payRateChangeKind(null, 20), null);
  assert.equal(payRateChangeKind(20, null), null);
});

test("raise email congratulates with the amount; decrease email does not", () => {
  const up = renderPayRateEmail({ full_name: "Eli Park" }, 18, 20.5);
  assert.match(up.subject, /Congratulations/);
  assert.match(up.subject, /\$2\.50\/hr/);
  assert.match(up.html, /\$18\.00\/hr/);
  assert.match(up.html, /\$20\.50\/hr/);
  const down = renderPayRateEmail({ full_name: "Eli Park" }, 20, 18);
  assert.doesNotMatch(down.subject + down.html, /Congratulations/);
  assert.match(down.html, /lowered by \$2\.00\/hr/);
});

// The handler uses serviceClient() from _staffAuth; swap in the fake.
const sb = createFakeSupabase({
  staff: [
    { id: "e1", full_name: "Eli Park", email: "eli@example.com", role: "employee", hourly_rate: 18, active: true },
    { id: "e2", full_name: "No Mail", email: "", role: "employee", hourly_rate: 18, active: true },
  ],
});
mock.module("../api/_staffAuth.js", { namedExports: { ...auth, serviceClient: () => sb } });
const { default: handler } = await import("../api/_handlers/admin-staff.js");

function patch(body) {
  const res = { statusCode: 0, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return handler({ method: "PATCH", body, headers: {} }, res).then(() => res);
}

test("PATCH with a new rate saves it and emails the person", async () => {
  sent.length = 0;
  const res = await patch({ id: "e1", hourly_rate: "20" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.pay_email, "sent");
  assert.equal(sb.tables.staff[0].hourly_rate, 20);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "eli@example.com");
  assert.match(sent[0].subject, /Congratulations/);
});

test("PATCH with the same rate (form re-save) sends nothing", async () => {
  sent.length = 0;
  const res = await patch({ id: "e1", full_name: "Eli Park", hourly_rate: "20.00" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.pay_email, undefined);
  assert.equal(sent.length, 0);
});

test("a failed email keeps the new rate and reports failed", async () => {
  sent.length = 0;
  sendResult = { success: false, error: "resend down" };
  const res = await patch({ id: "e1", hourly_rate: "19" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.pay_email, "failed");
  assert.equal(sb.tables.staff[0].hourly_rate, 19);
  sendResult = { success: true, id: "e1" };
});

test("no email on file: rate saved, reported as no_email", async () => {
  sent.length = 0;
  const res = await patch({ id: "e2", hourly_rate: "17" });
  assert.equal(res.body.pay_email, "no_email");
  assert.equal(sent.length, 0);
});
