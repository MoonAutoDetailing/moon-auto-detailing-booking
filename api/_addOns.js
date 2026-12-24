// Server side of booking add-ons: catalog loading, pricing/time on a booking, the customer's
// request photos, and recalculating a booking after admin changes its add-ons or sets a quote.
// Pricing rules live in lib/addOns.js so the booking page and the API agree.

import { computeAddOns, describeLine, QUOTE_SERVICE_CATEGORY, QUOTE_SERVICE_PHOTOS_MIN, QUOTE_SERVICE_PHOTO_KEY } from "../lib/addOns.js";
import { PHOTO_BUCKET } from "./_jobs.js";

export const ADD_ON_COLUMNS = `
  id, key, name, description, side, pricing_type, price_compact, price_midsized, price_oversized,
  unit_price, unit_label, max_quantity, sections, minutes_compact, minutes_midsized, minutes_oversized,
  minutes_per_unit, eligible_services, requires_key, starting_price, photos_required, photos_min,
  photo_prompt, active, sort_order`;

const round2 = (n) => Math.round(Number(n) * 100) / 100;

export async function loadAddOnCatalog(sb, { activeOnly = false } = {}) {
  let q = sb.from("add_ons").select(ADD_ON_COLUMNS).order("sort_order", { ascending: true });
  if (activeOnly) q = q.eq("active", true);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

/**
 * Prices a set of picks for a service variant row ({ vehicle_size, service: { category, level } }).
 * Returns the computeAddOns result; empty picks cost nothing and need no catalog read.
 */
export async function resolveBookingAddOns(sb, { variantRow, selections, allowInactive = false }) {
  const picks = Array.isArray(selections) ? selections.filter(Boolean) : [];
  if (!picks.length) {
    return { ok: true, errors: [], lines: [], total: 0, minutes: 0, quotePending: false, photoRequirements: [] };
  }
  const catalog = await loadAddOnCatalog(sb);
  return computeAddOns(
    catalog,
    {
      category: variantRow?.service?.category ?? null,
      level: variantRow?.service?.level ?? null,
      vehicleSize: variantRow?.vehicle_size ?? null,
      selections: picks
    },
    { allowInactive }
  );
}

export async function saveBookingAddOns(sb, bookingId, lines) {
  if (!lines?.length) return;
  const rows = lines.map((l) => ({ ...l, booking_id: bookingId }));
  const { error } = await sb.from("booking_add_ons").insert(rows);
  if (error) throw error;
}

// ---------- request photos (uploaded before the booking exists) ----------

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
export const REQUEST_PHOTO_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic" };

export function isUuid(v) {
  return typeof v === "string" && new RegExp(`^${UUID}$`).test(v);
}

export function requestPhotoPath(draftId, id, ext = "jpg") {
  return `requests/${draftId}/${id}.${ext}`;
}

export function isRequestPathForDraft(path, draftId) {
  const re = new RegExp(`^requests/${draftId}/${UUID}\\.(jpg|png|webp|heic)$`);
  return typeof path === "string" && isUuid(draftId) && re.test(path);
}

/** What photos a booking needs: add-on requirements plus the paint correction quote visit. */
export function photoRequirementsFor(variantRow, addOnResult) {
  const reqs = [...(addOnResult?.photoRequirements || [])];
  if (variantRow?.service?.category === QUOTE_SERVICE_CATEGORY) {
    reqs.push({ key: QUOTE_SERVICE_PHOTO_KEY, name: "Paint correction quote", min: QUOTE_SERVICE_PHOTOS_MIN });
  }
  return reqs;
}

/**
 * Checks the photos sent with a booking: each path must be in this draft's folder, the file
 * must really be in Storage, and every requirement must be met.
 * Returns { ok, message?, rows[] } — rows are ready for booking_photos (minus booking_id).
 */
export async function checkRequestPhotos(sb, { draftId, photos, requirements }) {
  const list = Array.isArray(photos) ? photos : [];
  const needed = requirements || [];
  if (!needed.length && !list.length) return { ok: true, rows: [] };
  if (!isUuid(draftId)) {
    return needed.length ? { ok: false, message: "Please add the required photos before booking." } : { ok: true, rows: [] };
  }
  const allowedKeys = new Set(needed.map((r) => r.key));
  const clean = [];
  const seenPaths = new Set();
  for (const p of list) {
    if (!p || !isRequestPathForDraft(p.path, draftId) || !allowedKeys.has(p.key) || seenPaths.has(p.path)) continue;
    seenPaths.add(p.path);
    clean.push({ add_on_key: p.key, storage_path: p.path });
  }

  if (clean.length) {
    const { data: files, error } = await sb.storage.from(PHOTO_BUCKET).list(`requests/${draftId}`, { limit: 100 });
    if (error) throw error;
    const present = new Set((files || []).map((f) => `requests/${draftId}/${f.name}`));
    for (let i = clean.length - 1; i >= 0; i--) if (!present.has(clean[i].storage_path)) clean.splice(i, 1);
  }

  // A photo belongs to one booking: paths already linked to a booking can't be reused.
  if (clean.length) {
    const { data: used, error } = await sb
      .from("booking_photos")
      .select("storage_path")
      .in("storage_path", clean.map((c) => c.storage_path));
    if (error) throw error;
    const taken = new Set((used || []).map((u) => u.storage_path));
    for (let i = clean.length - 1; i >= 0; i--) if (taken.has(clean[i].storage_path)) clean.splice(i, 1);
  }

  for (const r of needed) {
    const have = clean.filter((c) => c.add_on_key === r.key).length;
    if (have < r.min) {
      return {
        ok: false,
        message: `${r.name} needs ${r.min} photo${r.min === 1 ? "" : "s"}. Please add ${r.min - have} more before booking.`
      };
    }
  }
  return { ok: true, rows: clean };
}

export async function saveBookingPhotos(sb, bookingId, rows) {
  if (!rows?.length) return;
  const { error } = await sb.from("booking_photos").insert(rows.map((r) => ({ ...r, booking_id: bookingId })));
  if (error) throw error;
}

// ---------- reading a booking's add-ons ----------

export async function loadBookingAddOns(sb, bookingId) {
  const { data, error } = await sb
    .from("booking_add_ons")
    .select("id, add_on_key, name, pricing_type, quantity, sections, unit_price, price, starting_price, minutes, quote_note, quoted_at")
    .eq("booking_id", bookingId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data || [];
}

/** Plain-text lines for calendar, emails and the crew app. */
export function addOnTextLines(lines, catalog = []) {
  const sectionsByKey = new Map((catalog || []).map((a) => [a.key, a.sections || []]));
  return (lines || []).map((l) => {
    const label = describeLine(l, sectionsByKey.get(l.add_on_key));
    const price = l.price == null ? "quote" : `$${Number(l.price).toFixed(2)}${l.starting_price ? " (starting price)" : ""}`;
    return `${label} — ${price}`;
  });
}

// ---------- recalculating after an admin change ----------

/**
 * Re-derives add_ons_total / add_ons_minutes / add_ons_quote_pending and the booking total
 * from its booking_add_ons rows. Travel fee, pushback fee and any admin price override are
 * kept as they are: only the add-on part moves. A discount is on the service, never add-ons.
 * Returns the updated pricing fields.
 */
export async function recalcBookingAddOnTotals(sb, bookingId) {
  const { data: booking, error } = await sb
    .from("bookings")
    .select("id, base_price, total_price, discount_percent, discount_amount, add_ons_total")
    .eq("id", bookingId)
    .single();
  if (error) throw error;
  const lines = await loadBookingAddOns(sb, bookingId);

  const newAddOns = round2(lines.reduce((s, l) => s + (l.price == null ? 0 : Number(l.price)), 0));
  const minutes = lines.reduce((s, l) => s + Number(l.minutes || 0), 0);
  const quotePending = lines.some((l) => l.price == null);

  const base = Number(booking.base_price || 0);
  const pct = booking.discount_percent != null ? Number(booking.discount_percent) : null;
  const oldAddOns = Number(booking.add_ons_total || 0);
  const oldDiscount = Number(booking.discount_amount || 0);
  const newDiscount = pct != null ? round2(base * (pct / 100)) : 0;
  const oldTotal = Number(booking.total_price ?? base + oldAddOns);
  const total = round2(oldTotal - oldAddOns + oldDiscount + newAddOns - newDiscount);

  const update = {
    add_ons_total: newAddOns,
    add_ons_minutes: minutes,
    add_ons_quote_pending: quotePending,
    total_price: total
  };
  if (pct != null) update.discount_amount = newDiscount;
  const { error: upErr } = await sb.from("bookings").update(update).eq("id", bookingId);
  if (upErr) throw upErr;
  return { ...update, lines };
}

// ---------- Google Calendar description ----------

const CAL_HEADER = "Add-ons:";

/** "Add-ons:\n• Paint decontamination — $50.00 ..." or "" when there are none. */
export function addOnCalendarBlock(lines, catalog = []) {
  const text = addOnTextLines(lines, catalog);
  if (!text.length) return "";
  const quote = (lines || []).some((l) => l.price == null) ? "\n(Quote items still need a price.)" : "";
  return `${CAL_HEADER}\n${text.map((t) => `• ${t}`).join("\n")}${quote}`;
}

/** The add-on block is always the last part of the event description. */
export function replaceAddOnBlock(description, block) {
  const base = String(description || "");
  const idx = base.indexOf(`\n${CAL_HEADER}\n`);
  const head = (idx >= 0 ? base.slice(0, idx) : base.startsWith(`${CAL_HEADER}\n`) ? "" : base).replace(/\s+$/, "");
  return block ? (head ? `${head}\n${block}` : block) : head;
}
