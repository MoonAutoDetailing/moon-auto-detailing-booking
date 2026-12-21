// Builds an inner page from its copied GoDaddy content: sections in the same order, plus SEO details.
import { pageContent, section, fixHeadings, dedupeHeadings } from "./widgets.mjs";
import { faqSchema } from "./lib.mjs";
import { ORIGIN, BUSINESS_ID, businessSchema } from "./site.mjs";

// GoDaddy's footer is pure black on these pages and dark grey on the rest.
const BLACK_FOOTER = new Set(["about", "maintenance-detailing", "paint-correction", "vehicle-sizes", "valatie,-ny", "kinderhook,-ny", "chatham,-ny", "ghent,-ny", "bethlehem,-ny", "delmar,-ny", "selkirk,-ny", "hudson,-ny"]);

// meta: { slug, path, title, description, crumb, sections: { <index>: { divider, label, cls } }, schema: [] }
export function innerPage(meta) {
  const ws = pageContent(meta.slug);
  const parts = [];
  const faqs = [];
  ws.forEach((w, i) => {
    parts.push(section(w, (meta.sections || {})[i] || {}));
    if (w.faqItems) faqs.push(...w.faqItems);
  });
  const schema = [...(meta.schema || [])];
  if (faqs.length) schema.push(faqSchema(faqs));
  schema.push({ "@type": "WebPage", "@id": ORIGIN + meta.path + "#webpage", url: ORIGIN + meta.path, name: meta.title, description: meta.description, isPartOf: { "@id": ORIGIN + "/#website" }, about: { "@id": BUSINESS_ID } });
  return {
    path: meta.path,
    title: meta.title,
    description: meta.description,
    breadcrumb: meta.crumb ? [["Home", "/"], ...meta.crumb] : undefined,
    schema,
    preload: meta.preload,
    footerClass: BLACK_FOOTER.has(meta.slug) ? "black" : "",
    body: fixHeadings(dedupeHeadings(parts.join("\n"))),
  };
}

// A priced service for structured data, using only the prices shown on the page.
export function service({ name, path, description, offers }) {
  return {
    "@type": "Service",
    "@id": ORIGIN + path + "#service",
    name,
    serviceType: name,
    description,
    url: ORIGIN + path,
    provider: { "@id": BUSINESS_ID },
    areaServed: businessSchema().areaServed,
    offers: offers.map(([n, price]) => ({ "@type": "Offer", name: n, price: String(price), priceCurrency: "USD", url: ORIGIN + "/booking/" })),
  };
}
