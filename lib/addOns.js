/**
 * Booking add-ons: eligibility, pricing and time. Pure functions shared by the booking
 * page (browser, served as /lib/addOns.js) and the API (server is the source of truth).
 *
 * An add-on row comes from public.add_ons. A selection is what the customer picked:
 *   { key, quantity?, sections? }
 * quantity is for per_unit add-ons (spots, lights); sections for per_section (carpet, seats).
 */

export const VEHICLE_SIZES = ["compact", "midsized", "oversized"];
export const QUOTE_SERVICE_CATEGORY = "Paint Correction Quote";
export const QUOTE_SERVICE_PHOTOS_MIN = 2;
export const QUOTE_SERVICE_PHOTO_KEY = "paint_correction_quote";

const round2 = (n) => Math.round(Number(n) * 100) / 100;

export function serviceKey(category, level) {
  return `${category}:${Number(level)}`;
}

export function normalizeSize(size) {
  const s = String(size || "").trim().toLowerCase();
  return VEHICLE_SIZES.includes(s) ? s : null;
}

/** Monthly Detail never takes add-ons, whatever the catalog says. */
export function serviceTakesAddOns(category) {
  return category !== "Monthly Detail" && category !== QUOTE_SERVICE_CATEGORY;
}

export function isEligible(addOn, category, level) {
  if (!addOn || !serviceTakesAddOns(category)) return false;
  const list = Array.isArray(addOn.eligible_services) ? addOn.eligible_services : [];
  return list.includes(serviceKey(category, level));
}

/** Add-ons a customer can see for this service, in display order. */
export function eligibleAddOns(catalog, category, level, { includeInactive = false } = {}) {
  return (catalog || [])
    .filter((a) => (includeInactive || a.active) && isEligible(a, category, level))
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
}

/** Carpet/seat sections that exist on this vehicle size. */
export function sectionsFor(addOn, vehicleSize) {
  const size = normalizeSize(vehicleSize);
  const list = Array.isArray(addOn?.sections) ? addOn.sections : [];
  return list.filter((s) => !Array.isArray(s.sizes) || !s.sizes.length || s.sizes.includes(size));
}

function sizeValue(addOn, prefix, size) {
  const v = addOn?.[`${prefix}_${size}`];
  return v == null || v === "" ? null : Number(v);
}

/**
 * Price and minutes for one picked add-on on one vehicle size.
 * Returns { price, unit_price, quantity, sections, minutes, minutes_configured, quote }.
 * price is null for quote items.
 */
export function priceAddOn(addOn, vehicleSize, selection = {}) {
  const size = normalizeSize(vehicleSize);
  const type = addOn.pricing_type;
  let quantity = 1;
  let sections = [];
  let price = null;
  let unitPrice = addOn.unit_price == null ? null : Number(addOn.unit_price);
  let minutes = 0;
  let minutesConfigured = true;

  if (type === "per_section") {
    const valid = new Set(sectionsFor(addOn, size).map((s) => s.key));
    sections = [...new Set((selection.sections || []).filter((k) => valid.has(k)))];
    quantity = Math.max(sections.length, 1);
    price = round2(unitPrice * sections.length);
    if (addOn.minutes_per_unit == null) minutesConfigured = false;
    minutes = Number(addOn.minutes_per_unit || 0) * sections.length;
  } else if (type === "per_unit") {
    const max = Number(addOn.max_quantity || 12);
    quantity = Math.min(Math.max(Math.floor(Number(selection.quantity) || 1), 1), max);
    price = round2(unitPrice * quantity);
    if (addOn.minutes_per_unit == null) minutesConfigured = false;
    minutes = Number(addOn.minutes_per_unit || 0) * quantity;
  } else {
    if (type === "by_size") {
      unitPrice = sizeValue(addOn, "price", size);
      price = unitPrice == null ? null : round2(unitPrice);
    } else if (type === "flat") {
      price = unitPrice == null ? null : round2(unitPrice);
    } else {
      unitPrice = null;
      price = null; // quote
    }
    const m = sizeValue(addOn, "minutes", size);
    if (m == null) minutesConfigured = false;
    minutes = m || 0;
  }

  return {
    price,
    unit_price: unitPrice,
    quantity,
    sections,
    minutes: Math.max(0, Math.round(minutes)),
    minutes_configured: minutesConfigured,
    quote: type === "quote"
  };
}

/**
 * Validates and prices a full set of picks for one booking.
 * opts.allowInactive lets admin add an add-on that is switched off.
 * Returns { ok, errors[], lines[], total, minutes, quotePending, photoRequirements[] }.
 * lines[] are ready to insert into booking_add_ons (minus booking_id).
 */
export function computeAddOns(catalog, { category, level, vehicleSize, selections }, opts = {}) {
  const errors = [];
  const size = normalizeSize(vehicleSize);
  const picks = Array.isArray(selections) ? selections : [];
  const byKey = new Map((catalog || []).map((a) => [a.key, a]));
  const seen = new Set();
  const lines = [];

  if (picks.length && !serviceTakesAddOns(category)) {
    return { ok: false, errors: ["Add-ons can't be added to this service."], lines: [], total: 0, minutes: 0, quotePending: false, photoRequirements: [] };
  }
  if (picks.length && !size) errors.push("Vehicle size is needed to price add-ons.");

  for (const pick of picks) {
    const key = pick && String(pick.key || "");
    const addOn = byKey.get(key);
    if (!addOn) { errors.push(`Unknown add-on: ${key || "(blank)"}`); continue; }
    if (seen.has(key)) { errors.push(`${addOn.name} was added twice.`); continue; }
    seen.add(key);
    if (!opts.allowInactive && !addOn.active) { errors.push(`${addOn.name} isn't available right now.`); continue; }
    if (!isEligible(addOn, category, level)) { errors.push(`${addOn.name} can't be added to this service.`); continue; }
    if (!size) continue;
    const priced = priceAddOn(addOn, size, pick);
    if (addOn.pricing_type === "per_section" && !priced.sections.length) {
      errors.push(`Pick at least one section for ${addOn.name}.`);
      continue;
    }
    if (!opts.allowInactive && !priced.minutes_configured) {
      errors.push(`${addOn.name} isn't available right now.`);
      continue;
    }
    lines.push({
      add_on_id: addOn.id ?? null,
      add_on_key: addOn.key,
      name: addOn.name,
      pricing_type: addOn.pricing_type,
      quantity: priced.quantity,
      sections: priced.sections,
      unit_price: priced.unit_price,
      price: priced.price,
      starting_price: !!addOn.starting_price,
      minutes: priced.minutes
    });
  }

  for (const line of lines) {
    const addOn = byKey.get(line.add_on_key);
    if (addOn.requires_key && !seen.has(addOn.requires_key)) {
      const req = byKey.get(addOn.requires_key);
      errors.push(`${addOn.name} needs ${req ? req.name : addOn.requires_key} added too.`);
    }
  }

  const total = round2(lines.reduce((sum, l) => sum + (l.price == null ? 0 : Number(l.price)), 0));
  const minutes = lines.reduce((sum, l) => sum + l.minutes, 0);
  const photoRequirements = lines
    .map((l) => byKey.get(l.add_on_key))
    .filter((a) => a.photos_required && Number(a.photos_min) > 0)
    .map((a) => ({ key: a.key, name: a.name, min: Number(a.photos_min), prompt: a.photo_prompt || "" }));

  return {
    ok: errors.length === 0,
    errors,
    lines,
    total,
    minutes,
    quotePending: lines.some((l) => l.price == null),
    photoRequirements
  };
}

/** Removing an add-on also removes anything that depends on it (hand wax needs paint decon). */
export function dropDependents(catalog, selections) {
  const byKey = new Map((catalog || []).map((a) => [a.key, a]));
  let picks = [...(selections || [])];
  let changed = true;
  while (changed) {
    changed = false;
    const keys = new Set(picks.map((p) => p.key));
    const next = picks.filter((p) => {
      const req = byKey.get(p.key)?.requires_key;
      return !req || keys.has(req);
    });
    if (next.length !== picks.length) { picks = next; changed = true; }
  }
  return picks;
}

/**
 * "Upgrading to Level 2 includes these for $X less." Returns the savings in dollars when
 * the picked add-ons that Level 2 already includes cost more than the upgrade, else null.
 * level2Eligible: the add-on keys hidden on Level 2 (i.e. included there).
 */
export function upgradeSavings({ lines, level, upgradePriceDifference, includedInLevel2Keys }) {
  if (Number(level) !== 1 || !Number.isFinite(Number(upgradePriceDifference))) return null;
  const included = new Set(includedInLevel2Keys || []);
  const coveredTotal = (lines || [])
    .filter((l) => included.has(l.add_on_key) && l.price != null)
    .reduce((s, l) => s + Number(l.price), 0);
  const savings = round2(coveredTotal - Number(upgradePriceDifference));
  return savings > 0 ? savings : null;
}

/** "Starting at $50" / "$25 per section" / "Quote" for the picker. */
export function priceLabel(addOn, vehicleSize) {
  const size = normalizeSize(vehicleSize);
  const money = (n) => `$${Number(n).toFixed(Number(n) % 1 ? 2 : 0)}`;
  const start = addOn.starting_price ? "Starting at " : "";
  switch (addOn.pricing_type) {
    case "by_size": {
      const p = sizeValue(addOn, "price", size);
      return p == null ? "" : `${start}${money(p)}`;
    }
    case "flat": return `${start}${money(addOn.unit_price)}`;
    case "per_unit": return `${start}${money(addOn.unit_price)} per ${addOn.unit_label || "item"}`;
    case "per_section": return `${start}${money(addOn.unit_price)} per ${addOn.unit_label || "section"}`;
    default: return "Quote";
  }
}

/** One line of text for emails, calendar and crew: "Carpet shampoo (Front driver, Trunk)". */
const DEFAULT_SECTION_LABELS = {
  front_driver: "Front driver", front_passenger: "Front passenger", rear_driver: "Rear driver",
  rear_passenger: "Rear passenger", third_left: "3rd row left", third_right: "3rd row right", trunk: "Trunk"
};

export function describeLine(line, catalogSections) {
  const name = line.name || line.add_on_key;
  if (line.pricing_type === "per_section" && line.sections?.length) {
    const labels = new Map([...Object.entries(DEFAULT_SECTION_LABELS), ...(catalogSections || []).map((s) => [s.key, s.label])]);
    return `${name} (${line.sections.map((k) => labels.get(k) || k.replace(/_/g, " ")).join(", ")})`;
  }
  if (line.pricing_type === "per_unit" && Number(line.quantity) > 1) return `${name} × ${line.quantity}`;
  return name;
}
