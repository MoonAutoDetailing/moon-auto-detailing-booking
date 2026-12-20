// Shared page parts for the marketing site: <head>, menu, footer, images, FAQ and structured data.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BUSINESS, ORIGIN, NAV, businessSchema } from "./site.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const IMAGES = JSON.parse(readFileSync(join(here, "images.built.json"), "utf8"));

export const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// <img> with every size we made, so phones load small files.
export function img(name, { alt, sizes = "100vw", cls = "", eager = false, width } = {}) {
  const m = IMAGES[name];
  if (!m) throw new Error(`no image ${name}: run site/tools/images.py`);
  if (alt === undefined) throw new Error(`image ${name} needs alt text`);
  const ext = name.endsWith("-png") || name === "favicon" ? "png" : "webp";
  const srcset = m.widths.map((w) => `/assets/img/${name}-${w}.${ext} ${w}w`).join(", ");
  const w = width || m.w;
  const h = Math.round((m.h * w) / m.w);
  return `<img src="/assets/img/${name}-${m.widths[0]}.${ext}" srcset="${srcset}" sizes="${sizes}" width="${w}" height="${h}" alt="${esc(alt)}"${cls ? ` class="${cls}"` : ""}${eager ? ' fetchpriority="high"' : ' loading="lazy" decoding="async"'}>`;
}
export function srcset(name) {
  const m = IMAGES[name];
  return m.widths.map((w) => `/assets/img/${name}-${w}.webp ${w}w`).join(", ");
}

const caret = '<svg class="caret" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 6h20L12 18z"/></svg>';
const isCurrent = (href, path) => (href === path ? ' aria-current="page"' : "");

function navHtml(path) {
  const items = NAV.map((it, i) => {
    if (!it.children) return `<li><a href="${it.href}"${isCurrent(it.href, path)}>${esc(it.label)}</a></li>`;
    const id = `dd-${i}`;
    const kids = it.children.map((c) => `<li><a href="${c.href}"${isCurrent(c.href, path)}>${esc(c.label)}</a></li>`).join("");
    return `<li><button type="button" aria-expanded="false" aria-controls="${id}">${esc(it.label)}${caret}</button><ul class="dropdown" id="${id}">${kids}</ul></li>`;
  }).join("");
  return `<nav class="nav" aria-label="Main">${"<ul>" + items + "</ul>"}</nav>`;
}

function drawerHtml(path) {
  const flat = NAV.flatMap((it) => (it.drawer ? it.drawer : [it]));
  const items = flat.map((it) => {
    if (!it.children) return `<li><a href="${it.href}"${isCurrent(it.href, path)}>${esc(it.label)}</a></li>`;
    return `<li><span class="grp">${esc(it.label)}</span><ul>${it.children.map((c) => `<li><a href="${c.href}"${isCurrent(c.href, path)}>${esc(c.label)}</a></li>`).join("")}</ul></li>`;
  }).join("");
  return `<div class="drawer" id="drawer" role="dialog" aria-modal="true" aria-label="Menu"><button type="button" class="close" aria-label="Close menu"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z"/></svg></button><ul>${items}</ul></div>`;
}

export function bar(path) {
  return `<div class="wrap bar"><a class="logo" href="/" aria-label="Moon Auto Detailing home">${img("logo", { alt: "Moon Auto Detailing logo", sizes: "196px", width: 196, eager: true })}</a>${navHtml(path)}<button type="button" class="menu-btn" aria-label="Open menu" aria-controls="drawer" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z"/></svg></button></div>${drawerHtml(path)}`;
}

const fbIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M24 12.07C24 5.41 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.1 10.13 24v-8.44H7.08v-3.49h3.04V9.41c0-3.02 1.8-4.7 4.54-4.7 1.31 0 2.68.24 2.68.24v2.97h-1.5c-1.5 0-1.96.93-1.96 1.89v2.26h3.32l-.53 3.5h-2.8V24C19.62 23.1 24 18.1 24 12.07"/></svg>';

function footerHtml(cls = "") {
  return `<footer class="site-footer${cls ? " " + cls : ""}"><div class="wrap"><div class="footer-main"><a class="fb" href="${BUSINESS.facebook}" target="_blank" rel="noopener" aria-label="Moon Auto Detailing on Facebook">${fbIcon}</a><p class="name">Moon Auto Detailing</p><p>Valatie, NY 12184</p><p><a href="tel:5184963691">(518) 496-3691</a></p></div><div class="footer-legal"><p>Copyright © 2026 Moon Auto Detailing &nbsp;- All Rights Reserved.</p><p>Powered by Moon Auto Detailing</p></div></div></footer>`;
}

function head(page) {
  const url = ORIGIN + page.path;
  const ogImage = ORIGIN + (page.ogImage || "/assets/img/og-corvette-1200.jpg");
  const graph = [businessSchema(), ...(page.schema || [])];
  if (page.breadcrumb) {
    graph.push({
      "@type": "BreadcrumbList",
      itemListElement: page.breadcrumb.map((b, i) => ({ "@type": "ListItem", position: i + 1, name: b[0], item: ORIGIN + b[1] })),
    });
  }
  const ld = JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c");
  return `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(page.title)}</title>
<meta name="description" content="${esc(page.description)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Moon Auto Detailing">
<meta property="og:url" content="${url}">
<meta property="og:title" content="${esc(page.title)}">
<meta property="og:description" content="${esc(page.description)}">
<meta property="og:image" content="${ogImage}">
<meta property="og:locale" content="en_US">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(page.title)}">
<meta name="twitter:description" content="${esc(page.description)}">
<meta name="twitter:image" content="${ogImage}">
<link rel="icon" href="/assets/img/favicon-32.png" sizes="32x32" type="image/png">
<link rel="icon" href="/assets/img/favicon-192.png" sizes="192x192" type="image/png">
<link rel="apple-touch-icon" href="/assets/img/favicon-180.png">
<link rel="preload" href="/assets/fonts/open-sans-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/titillium-web-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
${page.preload || ""}<link rel="stylesheet" href="/assets/site.css">
<link rel="stylesheet" href="/assets/type.css">
<script type="application/ld+json">${ld}</script>
<script defer src="/assets/site.js"></script>
<script defer src="/_vercel/insights/script.js"></script>`;
}

export function render(page) {
  const top = page.hero ? page.hero(bar(page.path)) : `<header class="site-header">${bar(page.path)}</header>`;
  return `<!DOCTYPE html>
<html lang="en-US">
<head>
${head(page)}
</head>
<body>
${top}
<main id="main">
${page.body.trim()}
</main>
${footerHtml(page.footerClass)}
</body>
</html>
`;
}

// FAQ block: same look as GoDaddy's accordion; answers are in the HTML for search engines and no-JS visitors.
export function faq(items, idPrefix = "faq", { raw = false } = {}) {
  const arrow = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 6h20L12 18z"/></svg>';
  return `<div class="faq">${items.map(([q, a], i) => `<details class="faq-item" id="${idPrefix}-${i + 1}"><summary><h3>${esc(q)}</h3>${arrow}</summary><div class="faq-a text">${raw ? a : `<p><strong>${a}</strong></p>`}</div></details>`).join("")}</div>`;
}
export function faqSchema(items) {
  const strip = (h) => h.replace(/<[^>]+>/g, "");
  return { "@type": "FAQPage", mainEntity: items.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: strip(a) } })) };
}

export const imageInfo = (name) => IMAGES[name];
