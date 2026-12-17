// Security S4: safe customer search filters, request-photo caps, no raw errors to the public,
// a locked dev helper, and the CRM tasks query only asking for columns that exist.
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFakeSupabase } from "./fakeSupabase.js";

process.env.SUPABASE_URL ||= "http://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-key";
process.env.GOOGLE_CALENDAR_ID ||= "cal@test";

let sb;
let storageFiles;
let calItems;
let calendarThrows;
let seasonClosed;
let adminOk;

const sbProxy = new Proxy({}, { get: (_t, k) => (typeof sb[k] === "function" ? sb[k].bind(sb) : sb[k]) });
mock.module("@supabase/supabase-js", { namedExports: { createClient: () => sbProxy } });
mock.module("../api/_googleCalendar.js", {
  namedExports: {
    CALENDAR_READONLY: "ro",
    CALENDAR_READWRITE: "rw",
    getCalendarClient: () => ({
      events: {
        list: async () => {
          if (calendarThrows) throw new Error("invalid_grant: secret service-account detail");
          return { data: { items: calItems } };
        }
      }
    })
  }
});
mock.module("../api/_seasonStatus.js", { namedExports: { isSeasonClosed: () => seasonClosed, SEASON_CLOSED_MESSAGE: "closed", parseSeasonFile: () => false } });
mock.module("../api/_verifyAdmin.js", {
  defaultExport: async () => { if (!adminOk) throw new Error("Missing admin session"); return { ok: true, admin: { id: "o1", role: "owner" } }; },
  namedExports: { verifyBookingStaff: async () => ({ ok: true }) }
});

const { customerSearchFilter, searchTerm } = await import("../api/_searchFilter.js");
const { checkRequestPhotos } = await import("../api/_addOns.js");
const { default: requestPhoto, MAX_PHOTOS_PER_REQUEST } = await import("../api/_handlers/booking-request-photo.js");
const { default: listBlocks } = await import("../api/_handlers/list-calendar-blocks.js");
const { default: checkAvailabilityHandler } = await import("../api/_handlers/check-availability.js");
const { default: devCreate } = await import("../api/_handlers/dev-create-test-booking.js");

const DRAFT = "11111111-1111-4111-8111-111111111111";
const PHOTO = (n) => `requests/${DRAFT}/2222222${n}-2222-4222-8222-222222222222.jpg`;

beforeEach(() => {
  storageFiles = [];
  calItems = [];
  calendarThrows = false;
  seasonClosed = false;
  adminOk = false;
  sb = createFakeSupabase({ bookings: [], booking_photos: [] });
  sb.storage = {
    from: () => ({
      list: async () => ({ data: storageFiles.map((name) => ({ name })), error: null }),
      createSignedUploadUrl: async (path) => ({ data: { signedUrl: `https://signed/${path}` }, error: null })
    })
  };
});

function res() {
  const r = { statusCode: 0, body: null, headers: {} };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.end = () => r;
  r.setHeader = (k, v) => { r.headers[k] = v; };
  return r;
}
let ip = 0;
async function call(handler, req) {
  const r = res();
  await handler({ method: "POST", headers: { "x-forwarded-for": `203.0.113.${++ip}` }, query: {}, ...req }, r);
  return r;
}

// ---------- search filters ----------

test("a search box can't add PostgREST filters of its own", () => {
  const f = customerSearchFilter("x%,id.not.is.null");
  assert.ok(!f.includes(",id.not.is.null"));
  assert.equal(f.split(",").length, 2); // name + email only
  assert.equal(searchTerm('a"b\\c(d)*e'), "a b c d  e");
  assert.equal(customerSearchFilter("()"), null);
});

test("phone search matches by digits; CRM search can add its own columns", () => {
  assert.match(customerSearchFilter("(518) 555"), /phone\.ilike\.%5%1%8%5%5%5%/);
  assert.equal(customerSearchFilter("Jo", ["address"]), "full_name.ilike.%Jo%,email.ilike.%Jo%,address.ilike.%Jo%");
});

test("search handlers use the shared safe filter (no raw .or strings left)", () => {
  for (const f of ["admin-search-customers", "admin-subscriptions", "admin-crm-customers", "admin-history"]) {
    const src = readFileSync(new URL(`../api/_handlers/${f}.js`, import.meta.url), "utf8");
    assert.ok(src.includes("customerSearchFilter"), `${f} should use customerSearchFilter`);
    assert.ok(!/\.or\(`[^`]*\$\{/.test(src), `${f} still builds a raw .or() string`);
  }
});

test("CRM tasks only asks crm_customer_summary for columns it has", () => {
  const src = readFileSync(new URL("../api/_handlers/admin-crm-tasks.js", import.meta.url), "utf8");
  const select = src.match(/from\("crm_customer_summary"\)\s*\.select\("([^"]+)"\)/)[1].split(",").map((c) => c.trim());
  assert.ok(!select.includes("status"));
  assert.ok(select.includes("crm_status"));
});

// ---------- request photos ----------

test("request photo uploads stop at the per-request cap", async () => {
  storageFiles = Array.from({ length: MAX_PHOTOS_PER_REQUEST }, (_, i) => `f${i}.jpg`);
  const r = await call(requestPhoto, { body: { draft_id: DRAFT, content_type: "image/jpeg" } });
  assert.equal(r.statusCode, 400);
  storageFiles = ["a.jpg"];
  const ok = await call(requestPhoto, { body: { draft_id: DRAFT, content_type: "image/jpeg" } });
  assert.equal(ok.statusCode, 200);
  assert.ok(ok.body.path.startsWith(`requests/${DRAFT}/`));
});

test("request photo uploads are closed with the season", async () => {
  seasonClosed = true;
  const r = await call(requestPhoto, { body: { draft_id: DRAFT, content_type: "image/jpeg" } });
  assert.equal(r.statusCode, 403);
});

test("a photo already linked to one booking can't be reused for another", async () => {
  storageFiles = [PHOTO(1).split("/").pop(), PHOTO(2).split("/").pop()];
  sb = Object.assign(createFakeSupabase({ booking_photos: [{ booking_id: "old", storage_path: PHOTO(1) }] }), { storage: sb.storage });
  const out = await checkRequestPhotos(sb, {
    draftId: DRAFT,
    photos: [{ key: "pet_hair", path: PHOTO(1) }, { key: "pet_hair", path: PHOTO(2) }],
    requirements: [{ key: "pet_hair", name: "Pet hair", min: 1 }]
  });
  assert.equal(out.ok, true);
  assert.deepEqual(out.rows.map((r) => r.storage_path), [PHOTO(2)]);
  const reused = await checkRequestPhotos(sb, {
    draftId: DRAFT,
    photos: [{ key: "pet_hair", path: PHOTO(1) }],
    requirements: [{ key: "pet_hair", name: "Pet hair", min: 1 }]
  });
  assert.equal(reused.ok, false);
});

// ---------- public endpoints: no raw errors, bounded input ----------

test("list-calendar-blocks hides internal errors and refuses huge or bad ranges", async () => {
  calendarThrows = true;
  const boom = await call(listBlocks, { method: "GET", query: { timeMin: "2027-01-04T05:00:00Z", timeMax: "2027-01-11T05:00:00Z" } });
  assert.equal(boom.statusCode, 500);
  assert.ok(!JSON.stringify(boom.body).includes("secret"));
  calendarThrows = false;
  const huge = await call(listBlocks, { method: "GET", query: { timeMin: "2027-01-01T00:00:00Z", timeMax: "2028-01-01T00:00:00Z" } });
  assert.equal(huge.statusCode, 400);
  const bad = await call(listBlocks, { method: "GET", query: { timeMin: "nope", timeMax: "2027-01-11T05:00:00Z" } });
  assert.equal(bad.statusCode, 400);
});

test("list-calendar-blocks reports all-day events as 8–6 New York time on each day", async () => {
  calItems = [{ start: { date: "2027-01-05" }, end: { date: "2027-01-07" } }];
  const r = await call(listBlocks, { method: "GET", query: { timeMin: "2027-01-04T05:00:00Z", timeMax: "2027-01-11T05:00:00Z" } });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.body.blocks, [
    { start: "2027-01-05T13:00:00.000Z", end: "2027-01-05T23:00:00.000Z", status: "confirmed" },
    { start: "2027-01-06T13:00:00.000Z", end: "2027-01-06T23:00:00.000Z", status: "confirmed" }
  ]);
});

test("check-availability only checks one job-sized range", async () => {
  const r = await call(checkAvailabilityHandler, { body: { start: "2027-01-05T14:00:00Z", end: "2027-02-05T14:00:00Z" } });
  assert.equal(r.statusCode, 400);
  assert.equal(r.body.available, false);
});

test("dev-create-test-booking needs a signed-in owner or manager", async () => {
  const prev = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = "preview";
  try {
    const r = await call(devCreate, {});
    assert.equal(r.statusCode, 401);
    process.env.VERCEL_ENV = "production";
    const prod = await call(devCreate, {});
    assert.equal(prod.statusCode, 404);
    delete process.env.VERCEL_ENV; // what production actually reports
    const unset = await call(devCreate, {});
    assert.equal(unset.statusCode, 404);
  } finally {
    if (prev === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = prev;
  }
});
