import { formatCurrency } from "../../lib/formatCurrency.js";

// Shared, non-invasive helpers for customer communications.
// This file is intentionally small to avoid touching stable booking logic.

function normalizeBaseUrl(url) {
  if (!url) return "";
  return String(url).trim().replace(/\/+$/, "");
}

export function getPublicBaseUrl() {
  // Emails must never rely on request host.
  // PUBLIC_BASE_URL is the source of truth; we keep a safe fallback to avoid hard failures.
  const env = normalizeBaseUrl(process.env.PUBLIC_BASE_URL);
  if (env) return env;

  const fallback = "https://moonautodetailingbooking.com";
  console.warn(
    "[emails] PUBLIC_BASE_URL missing; falling back to",
    fallback,
    "(set PUBLIC_BASE_URL in Vercel to remove this warning)"
  );
  return fallback;
}

export function buildManageUrl(manageToken) {
  const baseUrl = getPublicBaseUrl();
  return `${baseUrl}/manage-booking.html?token=${manageToken}`;
}

/** Manage Subscription link: use activation booking manage_token (not subscription id). */
export function buildManageSubscriptionUrl(manageToken) {
  const baseUrl = getPublicBaseUrl();
  return `${baseUrl}/manage-subscription.html?token=${manageToken}`;
}

/** Member booking page for a plan (same token as the plan portal). */
export function buildMemberBookingUrl(manageToken) {
  const baseUrl = getPublicBaseUrl();
  return `${baseUrl}/member-booking.html?token=${manageToken}`;
}

export function buildRescheduleUrl(rescheduleToken) {
  const baseUrl = getPublicBaseUrl();
  return `${baseUrl}/index.html?reschedule_token=${rescheduleToken}`;
}

export function formatServiceName(booking) {
  const svc = booking?.service_variants?.services ?? booking?.service_variant?.service;
  if (!svc) return "Detail Service";

  const category = svc.category?.trim();
  const level = svc.level;

  if (!category) return "Detail Service";
  if (category === "Paint Correction Quote") return "Paint Correction Quote Visit";
  if (level === null || level === undefined || level === "") return category;

  return `${category} (Level ${level})`;
}

/** Escape a value for HTML text or attributes. Use on every customer/staff/admin-entered value in an email. */
export const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** Add-on lines (booking_add_ons rows) for an email, plus the starting-price notice. */
export function addOnsBlockHtml(addOns) {
  const lines = Array.isArray(addOns) ? addOns : [];
  if (!lines.length) return { rows: "", notice: "" };
  const rows = lines.map((l) => {
    const qty = l.pricing_type === "per_unit" && Number(l.quantity) > 1 ? ` × ${l.quantity}` : "";
    const secs = l.pricing_type === "per_section" && l.sections?.length ? ` (${l.sections.length} section${l.sections.length === 1 ? "" : "s"})` : "";
    const price = l.price == null ? "Quote — we’ll send you a price" : `${l.starting_price ? "starting at " : ""}${formatCurrency(l.price)}`;
    return `<div style="margin-top:6px;"><b>${esc(l.name)}${qty}${secs}:</b> ${price}</div>`;
  }).join("");
  const flexible = lines.some((l) => l.starting_price || l.price == null);
  const notice = flexible
    ? `<div style="margin-top:8px; color:#92400e; background:#fef3c7; border-radius:8px; padding:8px 10px; font-size:14px; line-height:1.35;">
        Some prices are starting prices or quotes. The final price depends on your vehicle’s condition. We review your photos and will let you know before your appointment if anything changes.</div>`
    : "";
  return { rows, notice };
}

export function pricingBlockHtml({ serviceLabel, price, basePrice, travelFee, totalPrice, discountCode, discountPercent, discountAmount, addOns = null }) {
  const service = serviceLabel || "Service";
  const hasBreakdown = basePrice != null || travelFee != null || totalPrice != null;
  const total = hasBreakdown && totalPrice != null ? formatCurrency(totalPrice) : formatCurrency(price);
  const servicePriceLine = hasBreakdown && basePrice != null
    ? `<div><b>Service price:</b> ${formatCurrency(basePrice)}</div>`
    : `<div><b>Service:</b> ${esc(service)}</div>`;
  const travelLine = hasBreakdown && travelFee != null
    ? `<div style="margin-top:6px;"><b>Travel fee:</b> ${formatCurrency(travelFee)}</div>`
    : "";
  const hasDiscount = discountCode != null && (discountAmount != null ? discountAmount > 0 : discountPercent != null);
  const discountLine = hasDiscount
    ? `<div style="margin-top:6px;"><b>Discount (${esc(discountCode)}):</b> -${formatCurrency(discountAmount != null ? discountAmount : 0)}</div>`
    : "";
  const addOnHtml = addOnsBlockHtml(addOns);
  const cashNotice = hasBreakdown
    ? "We are a <b>cash-only</b> business. Travel fee is based on inbound drive time."
    : "We are a <b>cash-only</b> business. Travel fees may be added later if applicable.";

  return `
    <div style="margin:14px 0 10px; padding:12px 14px; border:1px solid #e5e7eb; border-radius:10px; background:#f9fbff;">
      ${servicePriceLine}
      ${addOnHtml.rows}
      ${travelLine}
      ${discountLine}
      <div style="margin-top:6px;"><b>${addOnHtml.notice ? "Estimated total" : "Total"} (cash only):</b> ${total}</div>
      ${addOnHtml.notice}
      <div style="margin-top:8px; color:#374151; font-size:14px; line-height:1.35;">
        ${cashNotice}
      </div>
    </div>
  `;
}
