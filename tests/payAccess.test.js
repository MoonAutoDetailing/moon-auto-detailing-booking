// Individual pay is for the owner only: what managers get from payroll, time clock and team,
// and what happens to tips on jobs with a manager or the owner.
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeSupabase } from "./fakeSupabase.js";

process.env.SESSION_SECRET ||= "x";
process.env.RESEND_API_KEY ||= "test";
let actor;
let sb;
mock.module("../api/_verifyAdmin.js", { defaultExport: async () => ({ ok: true, admin: actor }) });
mock.module("../api/_teamCoverage.js", { namedExports: { syncSafely: async () => {} } });
const auth = await import("../api/_staffAuth.js");
mock.module("../api/_staffAuth.js", {
  namedExports: { ...auth, serviceClient: () => sb, requireRole: async () => sb.tables.staff.find((s) => s.id === actor.id) },
});

const { default: payroll } = await import("../api/_handlers/admin-payroll.js");
const { default: time } = await import("../api/_handlers/admin-time.js");
const { default: team } = await import("../api/_handlers/admin-staff.js");
const { default: staffPay } = await import("../api/_handlers/staff-pay.js");
const { todayNY } = await import("../api/_subscriptions/lifecycle.js");
const { payWeek } = await import("../api/_timeclock.js");
const { addDays } = await import("../api/_schedule.js");

const owner = { id: "ow", name: "Ola", role: "owner" };
const manager = { id: "mo", name: "Mo", role: "manager" };
const week = payWeek(addDays(payWeek(todayNY()).weekStart, -7));
const at = (hours) => new Date(Date.parse(week.startISO) + hours * 3600000).toISOString();
// Rates no other number in the data can produce by accident.
const RATES = { ow: 41.37, mo: 31.19, ann: 21.73, bob: 19.61 };

beforeEach(() => {
  actor = owner;
  const person = (id, full_name, role) => ({ id, full_name, role, email: `${id}@example.com`, active: true, hourly_rate: RATES[id] });
  const job = (id, tip, staff_ids) => ({
    id, status: "completed", scheduled_start: at(34), customer_notes: null,
    job_payments: [{ amount_collected: 500, tip_amount: tip }], booking_staff: staff_ids.map((staff_id) => ({ staff_id })),
  });
  sb = createFakeSupabase({
    staff: [person("ow", "Ola West", "owner"), person("mo", "Mo Diaz", "manager"), person("ann", "Ann Lee", "employee"), person("bob", "Bob Ray", "employee")],
    time_entries: ["mo", "ann", "bob"].map((id) => ({ id: `t-${id}`, staff_id: id, clock_in_at: at(33), clock_out_at: at(38), verify_method: "gps" })),
    bookings: [job("j1", 20, ["ann", "bob"]), job("j2", 36, ["mo", "ann"])],
    expenses: [], payroll_runs: [], payroll_lines: [], time_entry_edits: [],
  });
});

function call(handler, method, { query = {}, body } = {}) {
  const res = { statusCode: 200, body: null, setHeader() {} };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.send = res.json;
  return handler({ method, query, body, headers: {} }, res).then(() => res);
}
const get = (h, query) => call(h, "GET", { query });
const post = (body) => call(payroll, "POST", { body: { week: week.weekStart, ...body } });
// Pay for the 5 hours each worked, per person, plus the rate itself.
const assertNoPay = (body) => {
  const text = JSON.stringify(body);
  assert.doesNotMatch(text, /hourly_rate|regular_pay|overtime_pay|"tips"|"total"|"totals"|"details"/);
  for (const r of Object.values(RATES)) for (const n of [r, Math.round(r * 500) / 100]) assert.ok(!text.includes(String(n)), `${n} leaked`);
};

test("payroll: a manager gets hours, and total labor cost only once the owner approved", async () => {
  actor = manager;
  const draft = await get(payroll);
  assert.equal(draft.statusCode, 200);
  assertNoPay(draft.body);
  assert.deepEqual(draft.body.people.map((p) => [p.full_name, p.regular_hours]), [["Ann Lee", 5], ["Bob Ray", 5], ["Mo Diaz", 5]]);
  assert.equal(draft.body.labor.available, false);

  actor = owner;
  assert.equal((await post({ action: "approve" })).statusCode, 200);
  actor = manager;
  const done = await get(payroll);
  assertNoPay(done.body);
  assert.deepEqual(done.body.labor, { available: true, labor_cost: 362.65, collected: 1000, direct_costs: 0, estimated_job_profit: 637.35 });
});

test("payroll: a manager's approve signs off hours only; CSV, reopen and paid are refused", async () => {
  // Employees only: even this week is the owner's to approve.
  sb.tables.time_entries = sb.tables.time_entries.filter((e) => e.staff_id !== "mo");
  actor = manager;
  const signed = await post({ action: "approve" });
  assert.deepEqual(signed.body, { ok: true, status: "draft", crew_approved: true });
  assert.equal(sb.tables.payroll_lines.length, 0);
  assert.equal((await post({ action: "approve" })).statusCode, 409);
  assert.equal((await get(payroll, { format: "csv" })).statusCode, 403);
  actor = owner;
  assert.equal((await post({ action: "approve" })).body.status, "approved");
  actor = manager;
  for (const action of ["reopen", "paid"]) assert.equal((await post({ action, payment_method: "Cash" })).statusCode, 403, action);
  assert.equal(sb.tables.payroll_runs[0].status, "approved");
});

test("payroll: the owner still sees everyone's pay, and held tips stay listed after approval", async () => {
  const draft = (await get(payroll)).body;
  assert.equal(draft.lines.find((l) => l.staff_id === "ann").hourly_rate, RATES.ann);
  assert.deepEqual(draft.lines.map((l) => [l.staff_id, l.tips]), [["ann", 10], ["bob", 10], ["mo", 0]]);
  assert.deepEqual(draft.held_tips.map((t) => [t.booking_id, t.tip]), [["j2", 36]]);
  await post({ action: "approve" });
  await post({ action: "paid", payment_method: "Cash" });
  const paid = (await get(payroll)).body;
  assert.equal(paid.run.status, "paid");
  assert.deepEqual(paid.held_tips.map((t) => [t.booking_id, t.tip]), [["j2", 36]]);
});

test("time clock and team: rates for the owner, none for a manager", async () => {
  assert.equal((await get(time, { week: week.weekStart })).body.people.find((p) => p.staff.id === "ann").staff.hourly_rate, RATES.ann);
  assert.equal((await get(team)).body.staff.find((p) => p.id === "ann").hourly_rate, RATES.ann);
  actor = manager;
  const t = await get(time, { week: week.weekStart });
  assert.equal(t.body.people.length, 4);
  assertNoPay(t.body);
  const list = await get(team);
  assert.equal(list.body.staff.length, 4);
  assertNoPay(list.body);
  const edited = await call(team, "PATCH", { body: { id: "ann", phone: "555-0100" } });
  assert.equal(edited.statusCode, 200);
  assertNoPay(edited.body);
  const added = await call(team, "POST", { body: { full_name: "New Person", email: "new@example.com", temp_password: "long-enough" } });
  assert.equal(added.statusCode, 201);
  assertNoPay(added.body);
});

test("my pay: a held tip is not in the estimate and the person is told", async () => {
  sb.tables.payroll_lines = [];
  actor = { id: "ann", role: "employee" };
  const { body } = await get(staffPay);
  assert.equal(body.rate, RATES.ann);
  assert.equal(body.last_week.tips, 10);
  assert.equal(body.last_week.tips_on_hold, 1);
});

test("a held tip stays listed when the manager later becomes an employee", async () => {
  await post({ action: "approve" });
  sb.tables.staff.find((s) => s.id === "mo").role = "employee";
  const { body } = await get(payroll);
  assert.deepEqual(body.held_tips.map((t) => [t.booking_id, t.tip]), [["j2", 36]]);
  assert.equal(body.totals.tips, 20);
});

test("my pay: a tip already inside a frozen week isn't reported as on hold", async () => {
  sb.tables.payroll_lines = [{
    id: "l1", staff_id: "ann", tips: 28, total: 136.65, details: { tip_jobs: [{ booking_id: "j1", share: 10 }, { booking_id: "j2", share: 18 }] },
    run: { week_start: week.weekStart, week_end: week.weekEnd, status: "approved", paid_at: null },
  }];
  actor = { id: "ann", role: "employee" };
  const { body } = await get(staffPay);
  assert.equal(body.last_week.tips, 28);
  assert.equal(body.last_week.tips_on_hold, 0);
  assert.equal("details" in body.last_week, false);
});
