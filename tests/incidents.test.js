// Incident and safety reports: anyone on the team can file one, injury details and photos stay
// with the owner, a re-sent report is saved once, and closing needs the cause, fix and check.
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFakeSupabase } from "./fakeSupabase.js";

process.env.SUPABASE_URL ||= "http://fake";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "fake";
process.env.SESSION_SECRET ||= "x";
process.env.RESEND_API_KEY ||= "re_test";
process.env.PUBLIC_BASE_URL ||= "https://example.test";

const id = (n) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const PEOPLE = {
  owner: { id: id(1), full_name: "Olive Owner", role: "owner", email: "owner@example.com", active: true },
  manager: { id: id(2), full_name: "Max Manager", role: "manager", email: "manager@example.com", active: true },
  manager2: { id: id(3), full_name: "Mia Manager", role: "manager", email: "manager2@example.com", active: true },
  emp: { id: id(4), full_name: "Eddie Employee", role: "employee", email: "emp@example.com", active: true },
  emp2: { id: id(5), full_name: "Erin Employee", role: "employee", email: "emp2@example.com", active: true },
};
const JOB = id(6);

let sb, emails, emailWorks, missingTables, rpcFails;
beforeEach(() => {
  emails = [];
  emailWorks = true;
  missingTables = false;
  rpcFails = false;
  const fake = createFakeSupabase({ staff: Object.values(PEOPLE), bookings: [{ id: JOB, scheduled_start: "2026-12-24T15:00:00Z", customers: { full_name: "Casey Customer" }, vehicles: { vehicle_make: "Honda" } }] });
  let number = 0;
  sb = {
    tables: fake.tables,
    from(name) {
      const q = fake.from(name);
      if (missingTables && name.startsWith("incident_")) q.run = () => ({ data: null, error: { code: "PGRST205", message: "no table" } });
      if (name === "incident_reports") {
        const insert = q.insert.bind(q);
        q.insert = (row) => insert({ number: ++number, status: "new", version: 1, ...row }); // database defaults
      }
      return q;
    },
    // Same contract as the database function: everything is saved, or nothing.
    async rpc(name, { p_id, p_version, p_update, p_private, p_logs }) {
      assert.equal(name, "incident_follow_up");
      if (rpcFails) return { data: null, error: { message: "db down" } };
      const row = fake.tables.incident_reports.find((r) => r.id === p_id && r.version === p_version);
      if (!row) return { data: false, error: null };
      Object.assign(row, p_update, { version: p_version + 1 });
      if (p_private) {
        const all = (fake.tables.incident_private ||= []);
        let priv = all.find((x) => x.incident_id === p_id);
        if (!priv) all.push((priv = { incident_id: p_id }));
        Object.assign(priv, p_private);
      }
      for (const l of p_logs) await fake.from("incident_updates").insert({ incident_id: p_id, ...l });
      return { data: true, error: null };
    },
    storage: {
      from: (bucket) => ({
        createSignedUploadUrl: async (path) => ({ data: { signedUrl: `https://up.test/${bucket}/${path}` }, error: null }),
        createSignedUrls: async (paths, seconds) => ({ data: paths.map((path) => ({ path, signedUrl: `https://dl.test/${bucket}/${path}?s=${seconds}` })), error: null }),
      }),
    },
  };
});
mock.module("@supabase/supabase-js", { namedExports: { createClient: () => sb } });
mock.module("../api/_sendEmail.js", {
  namedExports: { sendBookingEmail: async (m) => { emails.push(m); return { success: emailWorks }; } },
});

const { signStaffToken } = await import("../api/_staffAuth.js");
const { default: staffIncidents } = await import("../api/_handlers/staff-incidents.js");
const { default: adminIncidents } = await import("../api/_handlers/admin-incidents.js");
const { incidentPhotoPath, parseReport } = await import("../api/_incidents.js");

async function call(handler, who, method, { body, query = {} } = {}) {
  const token = who && signStaffToken(PEOPLE[who]).token;
  const header = handler === staffIncidents ? "x-staff-session" : "x-admin-session";
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, setHeader() {} };
  await handler({ method, headers: token ? { [header]: token } : {}, query, body }, res);
  return res;
}
let seq = 0;
const key = () => `aaaaaaaa-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
const photoOf = (who) => incidentPhotoPath(PEOPLE[who].id, key(), "image/jpeg");
const base = { action: "report", types: ["near_miss"], date: "2026-12-20", time: "14:30", location: "HQ", description: "Hose slipped off the reel" };
const injury = { ...base, types: ["injury", "tool_damage"], injured_person: "Erin SECRETNAME", injury_details: "SECRETWOUND on the hand", medical_care: "doctor" };
const file = async (who, over = {}) => {
  const r = await call(staffIncidents, who, "POST", { body: { client_key: key(), ...base, ...over } });
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  return r.body;
};
const open = (who, incidentId) => call(adminIncidents, who, "GET", { query: { id: incidentId } });
const save = (who, body) => call(adminIncidents, who, "PATCH", { body });

test("signed-out callers get nothing; employees can't open the follow-up side", async () => {
  assert.equal((await call(staffIncidents, null, "GET")).statusCode, 401);
  assert.equal((await call(staffIncidents, null, "POST", { body: base })).statusCode, 401);
  assert.equal((await call(adminIncidents, null, "GET")).statusCode, 401);
  assert.equal((await call(adminIncidents, "emp", "GET")).statusCode, 401);
});

test("a report needs a kind, a past time, a place and what happened; times are New York times", () => {
  const p = (over) => parseReport({ client_key: key(), ...base, ...over }, { staffId: PEOPLE.emp.id, now: Date.parse("2026-12-24T18:00:00Z") });
  assert.match(p({ types: [] }).error, /kind of incident/);
  assert.match(p({ types: ["gossip"] }).error, /kind of incident/);
  assert.match(p({ time: "" }).error, /date and time/);
  assert.match(p({ date: "2026-12-25" }).error, /future/);
  assert.match(p({ location: " " }).error, /where/);
  assert.match(p({ description: "" }).error, /what happened/);
  assert.match(p({ client_key: "x" }).error, /Reload/);
  assert.equal(p({}).report.occurred_at, "2026-12-20T19:30:00.000Z");
  assert.equal(p({ injured_person: "someone" }).injury, null, "injury details are only kept for injuries");
  assert.equal(p({ ...injury, medical_care: undefined }).injury.medical_care, "unknown");
});

test("an unfinished injury section never blocks the report", async () => {
  const r = await file("emp", { types: ["injury"] });
  assert.equal(sb.tables.incident_private.length, 1);
  assert.equal((await open("owner", r.id)).body.incident.private.medical_care, "unknown");
});

test("health details are stored apart from the report and only the owner gets them", async () => {
  const photo = photoOf("emp");
  const r = await file("emp", { ...injury, photos: [photo], booking_id: JOB });
  await call(staffIncidents, "emp", "POST", { body: { action: "add", id: r.id, note: "SECRETNOTE stitches" } });
  assert.doesNotMatch(JSON.stringify(sb.tables.incident_reports), /SECRET/);

  const owner = (await open("owner", r.id)).body.incident;
  assert.equal(owner.private.injured_person, "Erin SECRETNAME");
  assert.equal(owner.photos.length, 1);
  assert.match(owner.photos[0].url, /incident-media\/.*\?s=600$/);
  assert.match(JSON.stringify(owner.updates), /SECRETNOTE/);
  assert.equal(owner.booking.customer, "Casey Customer");

  const res = await open("manager", r.id);
  assert.equal(res.statusCode, 200);
  assert.doesNotMatch(JSON.stringify(res.body), /SECRET|incident-media/);
  assert.equal(res.body.incident.private, null);
  assert.equal(res.body.incident.owner_has_more, true);
  assert.doesNotMatch(JSON.stringify((await call(adminIncidents, "manager", "GET")).body), /SECRET/);
});

test("managers see photos when nobody was hurt", async () => {
  const r = await file("emp", { types: ["property_damage"], photos: [photoOf("emp")] });
  assert.equal((await open("manager", r.id)).body.incident.photos.length, 1);
});

test("a manager's report goes to the owner only; employees only get their own back", async () => {
  const r = await file("manager");
  for (const who of ["manager", "manager2"]) {
    assert.equal((await open(who, r.id)).statusCode, 404, who);
    assert.deepEqual((await call(adminIncidents, who, "GET")).body.incidents, [], who);
    assert.equal((await save(who, { id: r.id, version: 1, root_cause: "x" })).statusCode, 404, who);
  }
  assert.equal((await open("owner", r.id)).statusCode, 200);
  assert.deepEqual(emails.map((e) => e.to), ["owner@example.com"]);

  await file("emp");
  assert.equal((await call(staffIncidents, "emp", "GET")).body.incidents.length, 1);
  assert.deepEqual((await call(staffIncidents, "emp2", "GET")).body.incidents, []);
});

test("the reporter sees the status but not the follow-up", async () => {
  const r = await file("emp");
  await save("owner", { id: r.id, version: 1, severity: "S2", root_cause: "REVIEWTEXT" });
  const mine = (await call(staffIncidents, "emp", "GET")).body;
  assert.equal(mine.incidents[0].status, "reviewing");
  assert.doesNotMatch(JSON.stringify(mine), /REVIEWTEXT|S2/);
});

test("sending the same report again saves it once, fills gaps and alerts once", async () => {
  const body = { ...injury, client_key: key(), photos: [photoOf("emp")] };
  const first = (await call(staffIncidents, "emp", "POST", { body })).body;
  sb.tables.incident_private.length = 0; // as if the connection dropped before this was saved
  const again = (await call(staffIncidents, "emp", "POST", { body })).body;
  assert.equal(again.number, first.number);
  assert.equal(sb.tables.incident_reports.length, 1);
  assert.equal(sb.tables.incident_private.length, 1);
  assert.equal(sb.tables.incident_photos.length, 1);
  assert.equal(emails.filter((e) => e.to === "owner@example.com").length, 1);
});

test("re-sending with new photos can't change a closed report, and shows up as an addition once it's been read", async () => {
  const body = { ...base, client_key: key(), photos: [photoOf("emp")] };
  const send = (photos) => call(staffIncidents, "emp", "POST", { body: { ...body, photos } });
  const r = (await send(body.photos)).body;
  await open("owner", r.id);
  assert.equal((await send(body.photos)).statusCode, 201, "an unchanged retry adds nothing");
  assert.equal((sb.tables.incident_updates || []).length, 0);
  const two = [...body.photos, photoOf("emp")];
  assert.equal((await send(two)).statusCode, 201);
  assert.equal(sb.tables.incident_updates.length, 1);
  assert.equal((await call(adminIncidents, "owner", "GET")).body.incidents[0].unread, true);

  await save("owner", { id: r.id, version: 1, severity: "S1", root_cause: "a", corrective_actions: "b", closure_evidence: "c", status: "closed" });
  assert.equal((await send(two)).statusCode, 201);
  assert.equal((await send([...two, photoOf("emp")])).statusCode, 409);
  assert.equal(sb.tables.incident_photos.length, 2);
});

test("a failed save leaves the report open and can be retried as is", async () => {
  const r = await file("emp", injury);
  const body = { id: r.id, version: 1, severity: "S1", root_cause: "a", corrective_actions: "b", closure_evidence: "c", private: { osha_status: "not_required" }, status: "closed" };
  rpcFails = true;
  assert.equal((await save("owner", body)).statusCode, 500);
  assert.equal((await open("owner", r.id)).body.incident.status, "new");
  rpcFails = false;
  assert.equal((await save("owner", body)).body.incident.status, "closed");
});

test("the alert email says nothing about who, where or what; a failed one is reported honestly", async () => {
  const r = await file("emp", { ...injury, location: "SECRETPLACE", description: "SECRETSTORY" });
  assert.equal(r.alerted, true);
  assert.deepEqual(emails.map((e) => e.to).sort(), ["manager2@example.com", "manager@example.com", "owner@example.com"]);
  assert.doesNotMatch(JSON.stringify(emails), /SECRET|Eddie/);
  emailWorks = false;
  assert.equal((await file("emp")).alerted, false);
});

test("photos: only images, only your own uploads, only on your own open report", async () => {
  const sign = (content_type) => call(staffIncidents, "emp", "POST", { body: { action: "sign", content_type } });
  assert.equal((await sign("application/pdf")).statusCode, 400);
  assert.match((await sign("image/jpeg")).body.path, new RegExp(`^incidents/${PEOPLE.emp.id}/[0-9a-f-]{36}\\.jpg$`));
  for (const bad of [photoOf("emp2"), `incidents/${PEOPLE.emp.id}/../x.jpg`, `receipts/${PEOPLE.emp.id}/${key()}.jpg`]) {
    assert.equal((await call(staffIncidents, "emp", "POST", { body: { client_key: key(), ...base, photos: [bad] } })).statusCode, 400, bad);
  }
  const r = await file("emp");
  assert.equal((await call(staffIncidents, "emp2", "POST", { body: { action: "add", id: r.id, note: "hi" } })).statusCode, 404);
});

test("closing: owner only, with the cause, fix and check filled in; closed reports are locked", async () => {
  const r = await file("emp", injury);
  const done = { severity: "S1", root_cause: "Worn grip", corrective_actions: "Replaced it", closure_evidence: "Tested on two jobs" };
  assert.match((await save("manager", { id: r.id, version: 1, ...done, status: "closed" })).body.error, /Only the owner/);
  assert.match((await save("owner", { id: r.id, version: 1, status: "closed" })).body.error, /Cause.*OSHA report/);
  const closed = await save("owner", { id: r.id, version: 1, ...done, private: { osha_status: "not_required" }, status: "closed" });
  assert.equal(closed.statusCode, 200, JSON.stringify(closed.body));
  assert.equal(closed.body.incident.status, "closed");
  assert.match((await save("manager", { id: r.id, version: 2, root_cause: "x" })).body.error, /closed/);
  assert.equal((await call(staffIncidents, "emp", "POST", { body: { action: "add", id: r.id, note: "late" } })).statusCode, 409);
  const reopened = (await save("owner", { id: r.id, version: 2, status: "reviewing" })).body.incident;
  assert.equal(reopened.status, "reviewing");
  assert.equal(reopened.closed_at, null);
  assert.equal(reopened.root_cause, "Worn grip");
});

test("a report stays unread for the owner until the owner opens it, even if a manager started on it", async () => {
  const r = await file("emp", injury);
  const unread = async (who) => (await call(adminIncidents, who, "GET")).body.incidents[0].unread;
  await save("manager", { id: r.id, version: 1, restriction: "Buffer locked away" });
  assert.equal(await unread("manager"), false);
  assert.equal(await unread("owner"), true);
  await open("manager", r.id);
  assert.equal(await unread("owner"), true);
  await open("owner", r.id);
  assert.equal(await unread("owner"), false);
  await call(staffIncidents, "emp", "POST", { body: { action: "add", id: r.id, note: "Went to the hospital" } });
  assert.equal(await unread("owner"), true, "new facts bring it back");
});

test("two people saving at once: the second is told to reload, and history keeps who changed what", async () => {
  const r = await file("emp", injury);
  assert.equal((await save("manager", { id: r.id, version: 1, restriction: "Buffer locked away" })).statusCode, 200);
  assert.equal((await save("owner", { id: r.id, version: 1, restriction: "" })).statusCode, 409);
  assert.equal((await save("manager", { id: r.id, version: 2, private: { claim_notes: "x" } })).statusCode, 400);
  const o = (await save("owner", { id: r.id, version: 2, private: { claim_notes: "CLAIM-SECRET" } })).body.incident;
  assert.equal(o.private.injured_person, "Erin SECRETNAME", "saving owner notes keeps the reporter's details");
  assert.deepEqual(o.updates.map((u) => [u.author, u.changed]), [["Max Manager", ["What stays stopped", "Status"]], ["Olive Owner", ["Insurance and claim notes"]]]);
  assert.doesNotMatch(JSON.stringify(sb.tables.incident_updates), /CLAIM-SECRET/);
  assert.equal((await open("manager", r.id)).body.incident.updates.length, 1);
});

test("before the database change is applied, the form says to call instead of failing silently", async () => {
  missingTables = true;
  const r = await call(staffIncidents, "emp", "POST", { body: { client_key: key(), ...base } });
  assert.equal(r.statusCode, 503);
  assert.match(r.body.error, /Call the owner/);
});

test("Today lists new reports first, injuries as urgent, and follow-ups that are due", async () => {
  const { attentionItems } = await import("../api/_handlers/admin-attention.js");
  const none = { forgotClockOut: [], onClock: [], overdueJobs: 0, timeOff: 0, expenses: 0, payrollReady: false, payrollHours: 0, drafts: 0 };
  const items = attentionItems({ ...none, forgotClockOut: ["Sam"], incidentsNew: 2, incidentInjury: true, incidentsDue: 1 }, { isOwner: false });
  assert.deepEqual(items.map((i) => i.key), ["incidents", "incidents-due", "clock"]);
  assert.match(items[0].detail, /hurt/);
});

test("incident tables are closed to the public keys and photos have their own private bucket", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261224180000_incident_reports.sql", import.meta.url), "utf8");
  for (const t of ["reports", "private", "photos", "updates"]) assert.match(sql, new RegExp(`alter table public\\.incident_${t} enable row level security`));
  assert.match(sql, /revoke all on public\.incident_reports, public\.incident_private, public\.incident_photos, public\.incident_updates from anon, authenticated/);
  assert.match(sql, /'incident-media', 'incident-media', false/);
  assert.doesNotMatch(sql, /create policy/i);
  // An injury report is never written to the phone.
  assert.doesNotMatch(readFileSync(new URL("../crew-incidents.js", import.meta.url), "utf8"), /localStorage|sessionStorage/);
});
