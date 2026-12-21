// W2: the marketing site (copy of the GoDaddy site). Checks the invisible SEO work on every built page
// and that the built HTML matches its source in site/ (run `node site/build.mjs` after editing).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const ORIGIN = "https://moonautodetailing.com";

const { render } = await import("../site/lib.mjs");
const pages = [];
for (const f of readdirSync(new URL("site/pages/", root)).filter((x) => x.endsWith(".mjs")).sort()) {
  pages.push((await import(new URL(`site/pages/${f}`, root).href)).default);
}
const outFile = (path) => (path === "/" ? "index.html" : decodeURIComponent(path.slice(1)) + "/index.html");

test("built pages are up to date with site/ (run node site/build.mjs)", () => {
  for (const p of pages) assert.equal(read(outFile(p.path)), render(p), `${outFile(p.path)} is stale`);
});

test("each page: one H1, one title, a 50-160 character description, canonical on moonautodetailing.com", () => {
  const titles = new Set();
  const descs = new Set();
  for (const p of pages) {
    const h = read(outFile(p.path));
    assert.equal((h.match(/<h1[\s>]/g) || []).length, 1, `${p.path} H1 count`);
    assert.equal((h.match(/<title>/g) || []).length, 1, p.path);
    const d = h.match(/<meta name="description" content="([^"]*)"/);
    assert.ok(d && d[1].length >= 50 && d[1].length <= 160, `${p.path} description length ${d && d[1].length}`);
    assert.ok(!titles.has(p.title) && !descs.has(p.description), `${p.path} title or description is not unique`);
    titles.add(p.title);
    descs.add(p.description);
    const c = h.match(/<link rel="canonical" href="([^"]+)"/);
    assert.equal(c && c[1], ORIGIN + p.path, `${p.path} canonical`);
    assert.match(h, /<meta property="og:title"/);
    assert.match(h, /<meta name="twitter:card"/);
    assert.doesNotMatch(h, /name="robots" content="noindex"/, p.path);
  }
});

test("headings go in order (no skipped levels) and none is empty or repeated", () => {
  for (const p of pages) {
    const h = read(outFile(p.path)).replace(/<script[\s\S]*?<\/script>/g, "");
    const hs = [...h.matchAll(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) => [+m[1], m[2].replace(/<[^>]+>/g, "").trim()]);
    let prev = 0;
    const seen = new Set();
    for (const [lvl, txt] of hs) {
      assert.ok(txt.length > 0, `${p.path} empty H${lvl}`);
      assert.ok(lvl <= prev + 1, `${p.path} H${lvl} "${txt}" skips a level`);
      // the same question text can appear once per FAQ only
      assert.ok(!seen.has(lvl + txt), `${p.path} repeats H${lvl} "${txt}"`);
      seen.add(lvl + txt);
      prev = lvl;
    }
  }
});

test("structured data parses and every page names the business; FAQ pages carry FAQPage", () => {
  for (const p of pages) {
    const h = read(outFile(p.path));
    const blocks = [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    assert.equal(blocks.length, 1, p.path);
    const g = JSON.parse(blocks[0][1])["@graph"];
    const biz = g.find((x) => x["@type"] === "AutomotiveBusiness");
    assert.ok(biz && biz.telephone && biz.address && biz.openingHoursSpecification, `${p.path} business`);
    if (/class="faq-item"/.test(h)) {
      const faq = g.find((x) => x["@type"] === "FAQPage");
      assert.ok(faq, `${p.path} has an FAQ but no FAQPage`);
      const shown = [...h.matchAll(/<summary><h3>([^<]+)<\/h3>/g)].map((m) => m[1].replace(/&amp;/g, "&").replace(/&quot;/g, '"'));
      assert.deepEqual(faq.mainEntity.map((q) => q.name), shown, `${p.path} FAQPage must match the visible questions`);
    }
  }
});

test("booking buttons go to /booking/, nothing links to the old booking domain or GoDaddy images", () => {
  for (const p of pages) {
    const h = read(outFile(p.path));
    assert.doesNotMatch(h, /moonautodetailingbooking\.com/, p.path);
    assert.doesNotMatch(h, /wsimg\.com|godaddy/i, p.path);
    // Book Now buttons (the menu's "Book now" item stays a link to the /book-now page, as on GoDaddy)
    for (const m of h.matchAll(/<a class="btn[^"]*" href="([^"]+)"[^>]*>([^<]*)</g)) {
      if (/^book now$/i.test(m[2].trim())) assert.match(m[1], /^\/booking\//, `${p.path} Book Now -> ${m[1]}`);
    }
  }
});

test("every image has alt text and a size, and every local file it uses exists", () => {
  for (const p of pages) {
    const h = read(outFile(p.path));
    for (const m of h.matchAll(/<img\b[^>]*>/g)) {
      assert.match(m[0], /\balt="[^"]+"/, `${p.path} ${m[0].slice(0, 80)}`);
      assert.match(m[0], /\bwidth="\d+" height="\d+"/, `${p.path} ${m[0].slice(0, 80)}`);
    }
    for (const m of h.matchAll(/(?:src|href|srcset|imagesrcset)="([^"]+)"/g)) {
      for (const part of m[1].split(",")) {
        const u = part.trim().split(" ")[0];
        if (u.startsWith("/assets/")) assert.ok(existsSync(new URL(u.slice(1), root)), `${p.path} missing ${u}`);
      }
    }
  }
});

test("internal links point at real pages", () => {
  const known = new Set([...pages.map((p) => p.path), "/booking/", "/booking/maintenance"]);
  const planned = JSON.parse(read("site/planned-pages.json"));
  for (const p of pages) {
    for (const m of read(outFile(p.path)).matchAll(/<a [^>]*href="(\/[^"#?]*)"/g)) {
      assert.ok(known.has(m[1]) || planned.includes(m[1]), `${p.path} links to unknown ${m[1]}`);
    }
  }
});

test("sitemap lists every page once; robots.txt allows crawlers and names the sitemap", () => {
  const sm = read("sitemap.xml");
  for (const p of pages) assert.equal(sm.split(`<loc>${ORIGIN}${p.path}</loc>`).length - 1, 1, p.path);
  const r = read("robots.txt");
  assert.match(r, /^User-agent: \*\nAllow: \//m);
  assert.match(r, /^Sitemap: https:\/\/moonautodetailing\.com\/sitemap\.xml$/m);
  assert.doesNotMatch(r, /Disallow: \/\s*$/m, "robots.txt must not block the whole site");
  assert.match(read("llms.txt"), /^# Moon Auto Detailing/);
});

test("fonts and scripts are self-hosted, so the content security policy needs no new sources", () => {
  for (const p of pages) {
    const h = read(outFile(p.path));
    for (const m of h.matchAll(/<script[^>]+src="(https?:[^"]+)"|<link[^>]+rel="(?:stylesheet|preload|icon)"[^>]+href="(https?:[^"]+)"/g)) assert.fail(`${p.path} loads ${m[1] || m[2]}`);
  }
});

test("public booking pages are in the sitemap with canonicals on moonautodetailing.com", () => {
  const sm = read("sitemap.xml");
  for (const [path, file] of [["/booking/", "booking/index.html"], ["/booking/maintenance", "booking/maintenance/index.html"], ["/booking/plan-signup", "booking/plan-signup/index.html"]]) {
    assert.equal(sm.split(`<loc>${ORIGIN}${path}</loc>`).length - 1, 1, path);
    assert.match(read(file), new RegExp(`<link rel="canonical" href="https://moonautodetailing\\.com${path.replace(/\//g, "\\/")}" />`), file);
  }
  assert.doesNotMatch(sm, /booking\/(manage|find|confirmed|member|my-plan|plan-login)/, "personal booking pages stay out of the sitemap");
});
