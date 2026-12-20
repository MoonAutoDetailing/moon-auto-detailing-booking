// Builds the marketing site: node site/build.mjs
// Each page in site/pages/ gives its SEO details and body; lib.mjs adds the shared <head>, menu,
// footer and structured data. Output is plain HTML that Vercel serves as it is (no build step on Vercel).
import { writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { render } from "./lib.mjs";
import { typeCss } from "./widgets.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

export function outFile(path) {
  return path === "/" ? "index.html" : decodeURIComponent(path.slice(1)) + "/index.html";
}

export async function loadPages() {
  const dir = join(here, "pages");
  const pages = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".mjs")).sort()) {
    pages.push((await import(pathToFileURL(join(dir, f)).href)).default);
  }
  return pages;
}

const pages = await loadPages();
for (const page of pages) {
  const out = outFile(page.path);
  mkdirSync(dirname(join(root, out)), { recursive: true });
  writeFileSync(join(root, out), render(page));
}
// Font sizes and colours measured from the GoDaddy pages (classes used by the inner pages).
writeFileSync(join(root, "assets", "type.css"), typeCss());
console.log("built", pages.length, "pages:", pages.map((p) => outFile(p.path)).join(", "));

// robots.txt, sitemap.xml and llms.txt come from the same page list, so they never go stale.
import { ORIGIN, BUSINESS } from "./site.mjs";
import { LLMS } from "./llms.mjs";

const today = new Date().toISOString().slice(0, 10);
// The public booking pages (their canonicals are on moonautodetailing.com too). The other /booking/ pages
// are personal (manage, find, confirmed, member, my-plan, plan-login) and stay out of the sitemap.
const BOOKING_PUBLIC = ["/booking/", "/booking/maintenance", "/booking/plan-signup"];
const urls = [...pages.map((p) => p.path), ...BOOKING_PUBLIC];
writeFileSync(
  join(root, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((u) => `  <url><loc>${ORIGIN}${u}</loc><lastmod>${today}</lastmod></url>`)
    .join("\n")}\n</urlset>\n`
);

const AI_BOTS = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-SearchBot", "Claude-User", "PerplexityBot", "Perplexity-User", "Google-Extended", "Applebot-Extended", "Bingbot", "Googlebot", "CCBot"];
writeFileSync(
  join(root, "robots.txt"),
  `# Moon Auto Detailing: search engines and AI assistants are welcome to read the whole public site.\n# Staff, admin and CRM pages carry noindex; /api/ is the booking system's server and has nothing to read.\nUser-agent: *\nAllow: /\nDisallow: /api/\n\n${AI_BOTS.map((b) => `User-agent: ${b}`).join("\n")}\nAllow: /\nDisallow: /api/\n\nSitemap: ${ORIGIN}/sitemap.xml\n`
);
writeFileSync(join(root, "llms.txt"), LLMS({ ORIGIN, BUSINESS }));
console.log("wrote sitemap.xml (" + urls.length + " addresses), robots.txt, llms.txt");
