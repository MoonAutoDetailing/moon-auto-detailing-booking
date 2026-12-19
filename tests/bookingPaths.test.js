// W1: the public booking pages live under /booking/. Every old address redirects to its new one
// with the query string intact (emailed ?token= links keep working), private pages are noindex,
// and nothing in the site or the emails still points at an old address.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const cfg = JSON.parse(read("vercel.json"));

// old address -> new address
const MOVES = {
  "/index.html": "/booking/",
  "/manage-booking.html": "/booking/manage",
  "/booking-lookup.html": "/booking/find",
  "/booking-confirmed.html": "/booking/confirmed",
  "/member-booking.html": "/booking/member",
  "/maintenance.html": "/booking/maintenance",
  "/subscription.html": "/booking/plan-signup",
  "/subscription-login.html": "/booking/plan-login",
  "/manage-subscription.html": "/booking/my-plan",
};
const NEW_FILES = {
  "/booking/": "booking/index.html",
  "/booking/manage": "booking/manage/index.html",
  "/booking/find": "booking/find/index.html",
  "/booking/confirmed": "booking/confirmed/index.html",
  "/booking/member": "booking/member/index.html",
  "/booking/maintenance": "booking/maintenance/index.html",
  "/booking/plan-signup": "booking/plan-signup/index.html",
  "/booking/plan-login": "booking/plan-login/index.html",
  "/booking/my-plan": "booking/my-plan/index.html",
};
const PUBLIC = ["/booking/", "/booking/maintenance", "/booking/plan-signup"];
const PRIVATE = ["/booking/manage", "/booking/member", "/booking/my-plan", "/booking/confirmed", "/booking/plan-login", "/booking/find"];

// Vercel passes the incoming query string through to the redirect destination.
// A rule with "has" only matches when the query has that key.
function follow(url) {
  const u = new URL(url, "https://example.com");
  const r = cfg.redirects.find((x) => x.source === u.pathname && (x.has || []).every((h) => h.type === "query" && u.searchParams.has(h.key)));
  if (!r) return null;
  return { status: r.permanent ? 308 : 307, location: r.destination + u.search + u.hash };
}

test("every old booking address redirects permanently to its new one, keeping the query", () => {
  const samples = {
    "/manage-booking.html?token=abc123": "/booking/manage?token=abc123",
    "/manage-subscription.html?token=abc123": "/booking/my-plan?token=abc123",
    "/member-booking.html?token=abc123": "/booking/member?token=abc123",
    "/index.html?reschedule_token=r1": "/booking/?reschedule_token=r1",
    "/index.html?subscription=1&frequency=monthly&category=combined": "/booking/?subscription=1&frequency=monthly&category=combined",
    "/index.html?waitlist_source=maintenance_page&waitlist_plan=combined-monthly#waitlist": "/booking/?waitlist_source=maintenance_page&waitlist_plan=combined-monthly#waitlist",
    "/booking-lookup.html": "/booking/find",
    "/booking-confirmed.html": "/booking/confirmed",
    "/maintenance.html": "/booking/maintenance",
    "/subscription.html": "/booking/plan-signup",
    "/subscription-login.html": "/booking/plan-login",
  };
  for (const [from, to] of Object.entries(samples)) {
    assert.deepEqual(follow(from), { status: 308, location: to }, from);
  }
  for (const [from, to] of Object.entries(MOVES)) {
    assert.deepEqual(follow(from), { status: 308, location: to }, from);
  }
  for (const r of cfg.redirects) assert.ok(!r.destination.includes("?"), `${r.source} must not replace the query`);
});

test("/ is the marketing home page; old booking links to / with booking query keys still reach /booking/", () => {
  assert.equal(follow("/"), null);
  assert.equal(follow("/?utm_source=google"), null);
  assert.deepEqual(follow("/?subscription=1&frequency=monthly"), { status: 307, location: "/booking/?subscription=1&frequency=monthly" });
  assert.deepEqual(follow("/?reschedule_token=r1"), { status: 307, location: "/booking/?reschedule_token=r1" });
  assert.deepEqual(follow("/?waitlist_source=maintenance_page&waitlist_plan=combined-monthly"), { status: 307, location: "/booking/?waitlist_source=maintenance_page&waitlist_plan=combined-monthly" });
  // The booking page reads these query keys; each one must be covered by a / redirect.
  const keys = new Set(cfg.redirects.filter((r) => r.source === "/").flatMap((r) => r.has.map((h) => h.key)));
  const page = read("booking/index.html") + read("booking-add-ons.js");
  for (const m of page.matchAll(/(?:params|urlParams)\.get\(["']([a-z_]+)["']\)/g)) {
    if (m[1] === "waitlist_plan" || m[1] === "frequency" || m[1] === "category") continue; // only sent together with a covered key
    assert.ok(keys.has(m[1]), `/?${m[1]}= links would land on the home page`);
  }
});

test("no redirect chains, loops, or redirects of admin, CRM, crew, API or season addresses", () => {
  const sources = new Set(cfg.redirects.map((r) => r.source));
  for (const r of cfg.redirects) {
    assert.ok(!sources.has(r.destination.split("?")[0]), `${r.source} -> ${r.destination} chains`);
    assert.ok(Object.prototype.hasOwnProperty.call(NEW_FILES, r.destination), `${r.destination} is not a booking page`);
  }
  for (const p of ["/admin.html", "/crm.html", "/staff.html", "/staff-login.html", "/season.js", "/api/router", "/api/cron-send-booking-reminders"]) {
    assert.equal(follow(p), null, `${p} must not redirect`);
  }
  assert.ok(!cfg.cleanUrls, "cleanUrls would move /admin.html and the other staff pages");
  assert.ok(!("trailingSlash" in cfg), "trailingSlash would add redirect hops");
});

test("each new address is a real file and the old files are gone (one page, one address)", () => {
  for (const f of Object.values(NEW_FILES)) assert.ok(existsSync(new URL(f, root)), `${f} missing`);
  for (const old of Object.keys(MOVES)) {
    if (old === "/index.html") continue; // index.html is now the marketing home page (checked below)
    assert.ok(!existsSync(new URL(old.slice(1), root)), `${old} still exists`);
  }
  assert.doesNotMatch(read("index.html"), /booking-add-ons|get-service-variants/, "index.html must be the marketing home, not the booking app");
  for (const p of ["admin.html", "crm.html", "staff.html", "staff-login.html", "season.js"]) {
    assert.ok(existsSync(new URL(p, root)), `${p} must stay where it is`);
  }
});

function sitePages() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(new URL(dir, root))) {
      const rel = dir + name;
      if (["node_modules", ".git", "tests", "docs", "supabase", "scripts", ".vercel"].includes(name)) continue;
      if (statSync(new URL(rel, root)).isDirectory()) walk(rel + "/");
      else if (/\.(html|js)$/.test(name)) out.push(rel);
    }
  };
  walk("");
  return out;
}

test("no page, script or email builds a link to an old address", () => {
  const old = /\/(index|manage-booking|booking-lookup|booking-confirmed|member-booking|maintenance|subscription|subscription-login|manage-subscription)\.html/;
  for (const f of sitePages()) {
    const m = read(f).match(old);
    assert.equal(m, null, `${f} still links to ${m && m[0]}`);
  }
});

test("emailed links use the new addresses", async () => {
  process.env.PUBLIC_BASE_URL = "https://book.example.com/";
  const s = await import("../api/_email/_shared.js");
  assert.equal(s.buildManageUrl("T"), "https://book.example.com/booking/manage?token=T");
  assert.equal(s.buildManageSubscriptionUrl("T"), "https://book.example.com/booking/my-plan?token=T");
  assert.equal(s.buildMemberBookingUrl("T"), "https://book.example.com/booking/member?token=T");
  assert.equal(s.buildRescheduleUrl("R"), "https://book.example.com/booking/?reschedule_token=R");
});

test("private pages are noindex (meta tag and X-Robots-Tag header) and not blocked in robots.txt", () => {
  const noindexHeader = (path) => cfg.headers.some((h) =>
    new RegExp("^" + h.source + "$").test(path) && h.headers.some((x) => x.key === "X-Robots-Tag" && /noindex/.test(x.value)));
  for (const p of PRIVATE) {
    assert.match(read(NEW_FILES[p]), /<meta name="robots" content="noindex"/, `${p} meta`);
    assert.ok(noindexHeader(p) && noindexHeader(p + "/"), `${p} header`);
  }
  for (const f of ["admin.html", "crm.html", "staff.html", "staff-login.html"]) {
    assert.match(read(f), /<meta name="robots" content="noindex"/, `${f} meta`);
    assert.ok(noindexHeader("/" + f), `${f} header`);
  }
  for (const p of PUBLIC) assert.ok(!noindexHeader(p), `${p} must stay indexable`);
  if (existsSync(new URL("robots.txt", root))) {
    for (const p of PRIVATE) assert.ok(!read("robots.txt").includes(`Disallow: ${p}`), `robots.txt hides the noindex on ${p}`);
  }
});

test("public booking pages have one title, a meta description and a canonical", () => {
  for (const p of PUBLIC) {
    const h = read(NEW_FILES[p]);
    assert.equal((h.match(/<title>/g) || []).length, 1, p);
    assert.ok(/<meta name="description" content="[^"]{50,160}"/.test(h), `${p} description`);
    const canon = h.match(/<link rel="canonical" href="([^"]+)"/);
    assert.ok(canon, `${p} canonical`);
    assert.equal(new URL(canon[1]).pathname, p, `${p} canonical path`);
    assert.doesNotMatch(h, /name="robots" content="noindex"/, p);
  }
});

test("moved pages use absolute asset paths and the season switch still loads", () => {
  for (const f of Object.values(NEW_FILES)) {
    const h = read(f);
    for (const m of h.matchAll(/(?:src|href)=["']([^"'#$]+)["']/g)) {
      const v = m[1];
      if (/^(https?:|mailto:|tel:|data:|\/)/.test(v)) continue;
      assert.fail(`${f} uses relative path ${v}`);
    }
    for (const m of h.matchAll(/^\s*import\s[^;\n]*?from\s+["']([^"']+)["']/gm)) assert.ok(m[1].startsWith("/"), `${f} imports ${m[1]}`);
  }
  for (const f of ["booking/index.html", "booking/maintenance/index.html"]) {
    assert.match(read(f), /<script src="\/season\.js"><\/script>/, f);
  }
  assert.equal(cfg.functions["api/router.js"].includeFiles, "season.js");
});
