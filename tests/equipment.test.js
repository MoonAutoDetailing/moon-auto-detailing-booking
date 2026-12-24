// Equipment register and maintenance log: the acceptance tests for IMP-137. A repair never
// returns equipment to service, reminders stay off until the manual is checked, corrections
// keep the original, and only the owner approves return to service.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFakeSupabase } from "./fakeSupabase.js";
import { effectiveLog, scheduleState, describeEquipment, summarize, LOG_KINDS, CONTROL_KINDS } from "../api/_equipment.js";

process.env.SESSION_SECRET ||= "test-secret";
process.env.SUPABASE_URL ||= "http://fake";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "fake";

const people = [
  { id: "00000000-0000-4000-8000-000000000001", full_name: "Test Owner", role: "owner", active: true },
  { id: "00000000-0000-4000-8000-000000000002", full_name: "Test Manager", role: "manager", active: true },
  { id: "00000000-0000-4000-8000-000000000003", full_name: "Test Employee", role: "employee", active: true },
  { id: "00000000-0000-4000-8000-000000000004", full_name: "Test Employee Two", role: "employee", active: true },
];
const [OWNER, MANAGER, EMPLOYEE, OTHER] = people;
const sb = createFakeSupabase({ staff: people, equipment: [], equipment_schedules: [], equipment_log: [] });
sb.storage = { from: () => ({ createSignedUrls: async (paths) => ({ data: paths.map((path) => ({ path, signedUrl: `signed:${path}` })), error: null }) }) };
mock.module("@supabase/supabase-js", { namedExports: { createClient: () => sb } });

const { default: handler } = await import("../api/_handlers/staff-equipment.js");
const { equipmentAttention } = await import("../api/_handlers/admin-attention.js");
const { signStaffToken } = await import("../api/_staffAuth.js");
const { todayNY } = await import("../api/_subscriptions/lifecycle.js");
const { DateTime } = await import("luxon");
const TODAY = todayNY();
const ago = (n) => DateTime.fromISO(TODAY, { zone: "utc" }).minus({ days: n }).toISODate();

async function call(who, body, query = {}) {
  const res = { statusCode: 0, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  await handler({ method: body ? "POST" : "GET", body, query, headers: who ? { "x-staff-session": signStaffToken(who).token } : {} }, res);
  // Entries written in the same millisecond would tie.
  await new Promise((r) => setTimeout(r, 2));
  return res;
}
async function ok(who, body) {
  const res = await call(who, body);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return res.body.item;
}
async function refused(status, who, body, message) {
  const res = await call(who, body);
  assert.equal(res.statusCode, status, JSON.stringify(res.body));
  if (message) assert.match(res.body.error, message);
  return res.body;
}
const add = (over = {}) => ok(MANAGER, { action: "save_equipment", name: "Test machine", category: "Power", has_meter: true, serial_number: "SN-TEST", ...over });
async function released(over) {
  const item = await add(over);
  return ok(OWNER, { action: "release", id: item.id, note: "Inspected", seen_holds: [] });
}

test("signed-out callers are refused; employees can't add equipment", async () => {
  assert.equal((await call(null)).statusCode, 401);
  await refused(403, EMPLOYEE, { action: "save_equipment", name: "X", category: "Power" });
});

test("new equipment starts on hold and only the owner releases it", async () => {
  const item = await add();
  assert.equal(item.status, "not_released");
  await refused(403, MANAGER, { action: "release", id: item.id, note: "Fine", seen_holds: [] }, /Only the owner/);
  await refused(403, EMPLOYEE, { action: "release", id: item.id, note: "Fine", seen_holds: [] });
  await refused(400, OWNER, { action: "release", id: item.id, seen_holds: [] }, /inspected or tested/);
  assert.equal((await ok(OWNER, { action: "release", id: item.id, note: "Inspected", seen_holds: [] })).status, "in_service");
});

test("an employee's report stops the equipment, and a logged repair doesn't restart it", async () => {
  const { id } = await released();
  let item = await ok(EMPLOYEE, { action: "log", kind: "defect", id, description: "Leaking" });
  assert.equal(item.status, "on_hold");
  const defect = item.defects[0].id;
  item = await ok(MANAGER, { action: "log", kind: "repair", id, action_taken: "New seal", defect_id: defect, stops_use: false, clears: [defect] });
  assert.equal(item.status, "on_hold");
  assert.equal(item.defects[0].repair_logged, true);
  await ok(MANAGER, { action: "log", kind: "service", id, action_taken: "Serviced" });
  await refused(409, MANAGER, { action: "close_defect", id, defect_id: defect, note: "Fixed" }, /owner/);
  await refused(403, MANAGER, { action: "release", id, note: "Fixed", seen_holds: [defect] });
  item = await ok(OWNER, { action: "release", id, note: "Ran it, no leak", seen_holds: [defect] });
  assert.equal(item.status, "in_service");
  assert.equal(item.defects.length, 0);
});

test("a problem reported while the owner is reviewing still holds the equipment", async () => {
  const { id } = await released();
  const first = (await ok(EMPLOYEE, { action: "log", kind: "defect", id, description: "Cord frayed" })).defects[0].id;
  await ok(EMPLOYEE, { action: "log", kind: "defect", id, description: "Smoke" });
  await refused(409, OWNER, { action: "release", id, note: "Cord replaced", seen_holds: [first] }, /new was reported/);
  // Even if a release that names only the first is stored, the second still holds it.
  const rows = [
    { id: "d1", kind: "defect", stops_use: true, entry_date: TODAY, created_at: "2026-12-01T10:00:00Z" },
    { id: "d2", kind: "defect", stops_use: true, entry_date: TODAY, created_at: "2026-12-01T10:00:01Z" },
    { id: "r1", kind: "release", clears: ["d1"], entry_date: TODAY, created_at: "2026-12-01T10:00:02Z" },
  ];
  assert.equal(describeEquipment({ id: "e" }, rows, [], TODAY).status, "on_hold");
});

test("a minor problem leaves it in service; a manager can close it", async () => {
  const { id } = await released();
  let item = await ok(EMPLOYEE, { action: "log", kind: "defect", id, description: "Label peeling", stops_use: false });
  assert.equal(item.status, "in_service");
  const defect_id = item.defects[0].id;
  await refused(403, EMPLOYEE, { action: "close_defect", id, defect_id, note: "ok" });
  item = await ok(MANAGER, { action: "close_defect", id, defect_id, note: "Label replaced" });
  assert.equal(item.defects.length, 0);
});

test("corrections keep the original, need a reason, and can't lift a hold", async () => {
  const { id } = await released();
  let item = await ok(EMPLOYEE, { action: "log", kind: "defect", id, description: "Wont start" });
  const entry_id = item.defects[0].id;
  await refused(400, EMPLOYEE, { action: "correct", id, entry_id, description: "Won't start" }, /why/);
  await refused(403, OTHER, { action: "correct", id, entry_id, description: "x", correction_reason: "x" });
  item = await ok(EMPLOYEE, { action: "correct", id, entry_id, description: "Starts, runs rough", stops_use: false, correction_reason: "Wrong symptom" });
  assert.equal(item.status, "on_hold");
  const shown = item.log.find((e) => e.id === entry_id);
  assert.equal(shown.description, "Starts, runs rough");
  assert.equal(shown.history[0].description, "Wont start");
  assert.equal(shown.correction_reason, "Wrong symptom");
  // Correcting a correction still points at the first entry; releases can't be corrected.
  item = await ok(MANAGER, { action: "correct", id, entry_id, description: "Runs rough", correction_reason: "Clearer" });
  assert.equal(item.log.find((e) => e.id === entry_id).history.length, 2);
  const release = item.log.find((e) => e.kind === "release").id;
  await refused(409, OWNER, { action: "correct", id, entry_id: release, description: "x", correction_reason: "x" });
});

test("a reminder stays off until the owner confirms the manual, and turns off when the interval changes", async () => {
  const { id } = await released();
  const task = { action: "save_schedule", id, task: "Oil change", initial_hours: 20, every_hours: 100, start_hours: 0, start_on: ago(1) };
  let item = await ok(MANAGER, task);
  let s = item.schedules[0];
  assert.equal(s.state, "not_active");
  assert.equal(s.due_hours, null);
  await ok(EMPLOYEE, { action: "log", kind: "reading", id, meter_hours: 25 });
  assert.equal((await call(OWNER)).body.summary.overdue.length, 0);

  const verify = { action: "verify_schedule", id, schedule_id: s.id, manual_ref: "Manual p. 1", confirmed: true, seen_updated_at: sb.tables.equipment_schedules.find((x) => x.id === s.id).updated_at ??= "2026-12-01T00:00:00Z" };
  await refused(403, MANAGER, verify);
  await refused(400, OWNER, { ...verify, confirmed: false });
  await refused(400, OWNER, { ...verify, manual_ref: "" });
  await refused(409, OWNER, { ...verify, seen_updated_at: "2020-01-01T00:00:00Z" });
  item = await ok(OWNER, verify);
  s = item.schedules[0];
  assert.equal(s.state, "overdue"); // 25 h against the 20 h first service
  assert.equal(s.due_hours, 20);
  await refused(403, MANAGER, { ...task, schedule_id: s.id, every_hours: 500 }, /owner/);
  await refused(403, MANAGER, { action: "remove_schedule", id, schedule_id: s.id });

  // After the first service the repeat interval applies.
  item = await ok(EMPLOYEE, { action: "log", kind: "service", id, action_taken: "Changed oil", meter_hours: 25, schedule_ids: [s.id] });
  assert.equal(item.schedules[0].due_hours, 125);
  assert.equal(item.schedules[0].state, "ok");
  assert.equal(item.last_service, TODAY);

  item = await ok(OWNER, { ...task, schedule_id: s.id, every_hours: 90 });
  assert.equal(item.schedules[0].state, "not_active");
  assert.equal(item.schedules[0].verified_at, null);
});

test("due dates: first and repeat days, yearly deadlines, missing and stale readings", () => {
  const base = { id: "s", active: true, start_on: "2026-01-10", schedule_ids: [] };
  const service = (entry_date, meter_hours = null) => ({ id: entry_date, kind: "service", entry_date, meter_hours, schedule_ids: ["s"], created_at: entry_date + "T12:00:00Z" });
  const state = (s, log, today) => scheduleState({ ...base, ...s }, {}, effectiveLog(log), today);

  assert.equal(state({ initial_days: 5, every_days: 30 }, [], "2026-01-12").due_date, "2026-01-15");
  assert.equal(state({ initial_days: 5, every_days: 30 }, [service("2026-01-15")], "2026-01-20").due_date, "2026-02-14");
  assert.equal(state({ every_days: 5 }, [], "2026-01-16").state, "overdue");
  assert.equal(state({ every_days: 5 }, [], "2026-01-15").state, "due_soon");

  const winter = { season_day: "11-01" };
  assert.equal(state(winter, [], "2026-06-01").due_date, "2026-11-01");
  assert.equal(state(winter, [], "2026-11-02").state, "overdue");
  assert.equal(state(winter, [service("2026-10-20")], "2026-10-21").due_date, "2027-11-01");
  assert.equal(state(winter, [service("2026-11-09")], "2026-11-10").due_date, "2027-11-01");
  assert.equal(state(winter, [service("2026-03-01")], "2026-06-01").due_date, "2026-11-01"); // spring work isn't next winter's

  const hours = { every_hours: 100, start_hours: 0 };
  assert.equal(state(hours, [], "2026-01-12").state, "needs_reading");
  assert.equal(state(hours, [service("2026-01-11")], "2026-01-12").state, "needs_reading"); // service without hours
  assert.equal(state(hours, [service("2026-01-11", 10)], "2026-01-12").due_hours, 110);
  assert.equal(state(hours, [service("2026-01-11", 10)], "2026-03-12").reading_problem, "No hour reading in 30 days");
});

test("services without hours are flagged; impossible readings are refused", async () => {
  const { id } = await released();
  let item = await ok(EMPLOYEE, { action: "log", kind: "service", id, action_taken: "Cleaned filter" });
  assert.equal(item.missing_readings.length, 1);
  assert.ok(summarize([item]).needs_reading.length);
  item = await ok(EMPLOYEE, { action: "correct", id, entry_id: item.missing_readings[0], action_taken: "Cleaned filter", meter_hours: 40, correction_reason: "Forgot hours" });
  assert.equal(item.missing_readings.length, 0);

  assert.equal((await refused(409, EMPLOYEE, { action: "log", kind: "reading", id, meter_hours: 4 }, /already read 40/)).meter_conflict, true);
  await refused(400, EMPLOYEE, { action: "log", kind: "reading", id, meter_hours: 50, entry_date: ago(3) }, /only 40/);
  await refused(400, EMPLOYEE, { action: "log", kind: "reading", id, meter_hours: "abc" });
  await refused(400, EMPLOYEE, { action: "log", kind: "reading", id, meter_hours: 41, entry_date: "2999-01-01" });
  await refused(403, EMPLOYEE, { action: "log", kind: "reading", id, meter_hours: 1, meter_replaced: true });
  assert.equal((await ok(MANAGER, { action: "log", kind: "reading", id, meter_hours: 1, meter_replaced: true })).meter.hours, 1);
});

test("a replaced meter keeps counting the machine's total hours", () => {
  const at = (id, entry_date, meter_hours, extra = {}) => ({ id, kind: "reading", entry_date, meter_hours, created_at: entry_date + "T12:00:00Z", ...extra });
  const log = [at("a", "2026-01-01", 500, { kind: "service", schedule_ids: ["s"] }), at("b", "2026-01-05", 550), at("c", "2026-01-06", 0, { meter_replaced: true })];
  const task = { id: "s", active: true, every_hours: 100, start_on: "2026-01-01" };
  const state = (extra) => scheduleState(task, {}, effectiveLog([...log, ...extra]), "2026-01-12");
  assert.equal(state([at("d", "2026-01-10", 20)]).state, "ok");
  assert.equal(state([at("d", "2026-01-10", 20)]).due_hours, 50); // 600 total, as the new meter shows it
  assert.equal(state([at("d", "2026-01-10", 60)]).state, "overdue");
});

test("an earlier reading can be corrected after a later one the same day", async () => {
  const { id } = await released();
  let item = await ok(EMPLOYEE, { action: "log", kind: "reading", id, meter_hours: 10 });
  const entry_id = item.log.find((e) => e.kind === "reading").id;
  await ok(EMPLOYEE, { action: "log", kind: "reading", id, meter_hours: 20 });
  item = await ok(EMPLOYEE, { action: "correct", id, entry_id, meter_hours: 10, notes: "Before the job", correction_reason: "Added a note" });
  assert.equal(item.meter.hours, 20);
  await refused(400, EMPLOYEE, { action: "correct", id, entry_id, meter_hours: 25, correction_reason: "x" }, /only 20/);
});

test("receipts must be your own upload; serial numbers are hidden from employees", async () => {
  const { id } = await released();
  const file = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.jpg";
  const entry = { action: "log", kind: "service", id, action_taken: "New belt", meter_hours: 1 };
  await refused(400, EMPLOYEE, { ...entry, receipt_path: `receipts/${MANAGER.id}/${file}` });
  const item = await ok(EMPLOYEE, { ...entry, receipt_path: `receipts/${EMPLOYEE.id}/${file}` });
  assert.equal(item.log[0].receipt_url, `signed:receipts/${EMPLOYEE.id}/${file}`);
  assert.equal("serial_number" in item, false);
  const list = await call(EMPLOYEE);
  assert.ok(!JSON.stringify(list.body).includes("SN-TEST"));
  assert.equal((await call(MANAGER, null, { id })).body.item.serial_number, "SN-TEST");
});

test("retired equipment comes back on hold", async () => {
  const { id } = await released();
  await ok(MANAGER, { action: "retire", id, note: "Worn out" });
  await refused(409, EMPLOYEE, { action: "log", kind: "service", id, action_taken: "x" }, /retired/);
  assert.equal((await ok(MANAGER, { action: "restore", id })).status, "on_hold");
});

test("Today shows holds, minor problems, overdue work and missing readings", () => {
  const rows = equipmentAttention({
    on_hold: [{ name: "A" }], defects: [{ name: "A", stops_use: true }, { name: "B", stops_use: false }],
    overdue: [{ name: "C", task: "Oil" }], needs_reading: [{ name: "D" }],
  });
  assert.deepEqual(rows.map((r) => r.key), ["equipment-hold", "equipment-defects", "equipment-overdue", "equipment-reading"]);
  assert.equal(rows[2].detail, "C: Oil");
  assert.deepEqual(equipmentAttention({ on_hold: [], defects: [], overdue: [], needs_reading: [] }), []);
});

test("the database allows exactly the entry kinds the code writes", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261224180000_equipment.sql", import.meta.url), "utf8");
  const kinds = sql.match(/check \(kind in \(([^)]*)\)\)/)[1].match(/\w+/g);
  assert.deepEqual([...kinds].sort(), [...LOG_KINDS, ...CONTROL_KINDS].sort());
});
