// Security S6: shared password retired in the pages, owner/manager sessions stay in the tab,
// no wildcard CORS, security headers on every response, non-site files kept off the site.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("no API handler lets other websites read its responses", () => {
  const dir = new URL("../api/_handlers/", import.meta.url);
  for (const f of readdirSync(dir)) {
    assert.ok(!read(`api/_handlers/${f}`).includes("Access-Control-Allow-Origin"), `${f} still sets CORS`);
  }
});

test("every response gets the security headers; frames allowed from our own pages only", () => {
  const cfg = JSON.parse(read("vercel.json"));
  const all = cfg.headers.find((h) => h.source === "/(.*)").headers;
  const get = (k) => all.find((h) => h.key === k)?.value;
  assert.equal(get("X-Content-Type-Options"), "nosniff");
  assert.equal(get("X-Frame-Options"), "SAMEORIGIN"); // admin embeds staff.html
  assert.equal(get("Referrer-Policy"), "strict-origin-when-cross-origin"); // not no-referrer: Maps key
  assert.match(get("Permissions-Policy"), /geolocation=\(self\)/); // crew clock-in
  assert.match(get("Content-Security-Policy"), /frame-ancestors 'self'/);
  assert.ok(!existsSync(new URL("../api/vercel.json", import.meta.url)));
});

test("tests, scripts and docs stay off the public site; lib/ and package files stay in", () => {
  const lines = read(".vercelignore").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  for (const p of ["supabase/", "tests/", "scripts/", "docs/", "ADD_ONS_DEPLOY.md"]) assert.ok(lines.includes(p), p);
  for (const p of ["lib/", "lib", "package.json", "package-lock.json"]) assert.ok(!lines.includes(p), `${p} must not be ignored`);
  assert.ok(!existsSync(new URL("../lib/email", import.meta.url)), "server email code moved to api/_email");
});

test("no page uses the retired shared-password login", () => {
  for (const p of ["admin.html", "crm.html", "staff.html", "staff-login.html", "booking/index.html"]) {
    assert.ok(!read(p).includes("/api/admin-login"), `${p} still calls admin-login`);
  }
  assert.match(read("crm.html"), /\/api\/staff-login/);
});

test("owner/manager tokens aren't written to localStorage; sign-outs clear every copy", () => {
  const admin = read("admin.html");
  assert.ok(!/localStorage\.setItem\("moon_staff_session", data\.token\);\s*return \{ staff: data\.staff \}/.test(admin));
  const login = read("staff-login.html");
  assert.match(login, /role === "employee"\) \{\s*try \{ localStorage\.setItem/);
  const crm = read("crm.html");
  const clear = crm.slice(crm.indexOf("function clearAdminSession"), crm.indexOf("async function performLogin"));
  for (const k of ['sessionStorage.removeItem("moon_admin_staff")', 'sessionStorage.removeItem("moon_staff_session")', 'localStorage.removeItem("moon_staff_session")']) {
    assert.ok(clear.includes(k), `CRM sign-out misses ${k}`);
  }
  assert.ok(!read("staff.html").includes("localStorage.setItem(TOKEN_KEY"), "crew app must not copy admin tokens to localStorage");
});

test("the booking page holds no Supabase key and loads no Supabase library", () => {
  const html = read("booking/index.html");
  assert.ok(!html.includes("supabase-js"));
  assert.ok(!/eyJhbGci/.test(html), "a Supabase JWT key is still in booking/index.html");
  assert.ok(!html.includes("SUPABASE_ANON_KEY"));
  assert.match(html, /\/api\/get-service-variants/);
});
