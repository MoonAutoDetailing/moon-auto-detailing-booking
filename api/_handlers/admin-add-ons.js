import verifyAdmin from "../_verifyAdmin.js";
import { serviceClient, parseBody } from "../_staffAuth.js";
import { loadAddOnCatalog, ADD_ON_COLUMNS } from "../_addOns.js";
import { addOnPriceDenied } from "../_authority.js";

/**
 * The add-on catalog editor.
 * GET  → { add_ons: [...all, including switched off], services: ["Exterior Detail:1", ...] }
 * POST { add_on: { id?, ...fields } } → { add_on } — creates (no id) or updates one add-on.
 * Only the owner creates add-ons or changes their prices; managers edit the rest.
 * An add-on can only be switched on once its minutes are set (also enforced in the database).
 */

const PRICING_TYPES = ["by_size", "flat", "per_unit", "per_section", "quote"];
const SIDES = ["exterior", "interior"];
const SIZES = ["compact", "midsized", "oversized"];

const num = (v) => (v === "" || v == null ? null : Number(v));
const int = (v) => (v === "" || v == null ? null : Math.round(Number(v)));

function bad(res, message) {
  return res.status(400).json({ error: message });
}

async function bookableServiceKeys(sb) {
  const { data, error } = await sb.from("services").select("category, level");
  if (error) throw error;
  return (data || [])
    .filter((s) => s.category !== "Monthly Detail" && s.category !== "Paint Correction Quote")
    .map((s) => `${s.category}:${s.level}`)
    .sort();
}

function minutesReady(row) {
  if (["per_unit", "per_section"].includes(row.pricing_type)) return row.minutes_per_unit != null;
  return SIZES.every((s) => row[`minutes_${s}`] != null);
}

export default async function handler(req, res) {
  let admin;
  try {
    admin = await verifyAdmin(req);
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const sb = serviceClient();

  try {
    if (req.method === "GET") {
      const [addOns, services] = await Promise.all([loadAddOnCatalog(sb), bookableServiceKeys(sb)]);
      return res.status(200).json({ add_ons: addOns, services });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    const input = parseBody(req).add_on || {};
    const services = new Set(await bookableServiceKeys(sb));

    const row = {
      name: String(input.name || "").trim(),
      description: input.description != null ? String(input.description).trim() || null : null,
      side: input.side,
      pricing_type: input.pricing_type,
      price_compact: num(input.price_compact),
      price_midsized: num(input.price_midsized),
      price_oversized: num(input.price_oversized),
      unit_price: num(input.unit_price),
      unit_label: input.unit_label != null ? String(input.unit_label).trim() || null : null,
      max_quantity: int(input.max_quantity) ?? 12,
      minutes_compact: int(input.minutes_compact),
      minutes_midsized: int(input.minutes_midsized),
      minutes_oversized: int(input.minutes_oversized),
      minutes_per_unit: int(input.minutes_per_unit),
      eligible_services: Array.isArray(input.eligible_services) ? [...new Set(input.eligible_services.map(String))] : [],
      requires_key: input.requires_key ? String(input.requires_key) : null,
      starting_price: !!input.starting_price,
      photos_required: !!input.photos_required,
      photos_min: int(input.photos_min) ?? 0,
      photo_prompt: input.photo_prompt != null ? String(input.photo_prompt).trim() || null : null,
      active: !!input.active,
      sort_order: int(input.sort_order) ?? 0,
      sections: Array.isArray(input.sections) ? input.sections : [],
      updated_at: new Date().toISOString()
    };

    if (!row.name) return bad(res, "Name is required.");
    if (!SIDES.includes(row.side)) return bad(res, "Pick exterior or interior.");
    if (!PRICING_TYPES.includes(row.pricing_type)) return bad(res, "Pick a pricing type.");
    for (const k of ["price_compact", "price_midsized", "price_oversized", "unit_price"]) {
      if (row[k] != null && (!Number.isFinite(row[k]) || row[k] < 0)) return bad(res, "Prices must be $0 or more.");
    }
    for (const k of ["minutes_compact", "minutes_midsized", "minutes_oversized", "minutes_per_unit"]) {
      if (row[k] != null && (!Number.isFinite(row[k]) || row[k] < 0 || row[k] > 600)) return bad(res, "Minutes must be between 0 and 600.");
    }
    if (row.pricing_type === "by_size" && SIZES.some((s) => row[`price_${s}`] == null)) return bad(res, "Enter a price for each vehicle size.");
    if (["flat", "per_unit", "per_section"].includes(row.pricing_type) && row.unit_price == null) return bad(res, "Enter a price.");
    if (row.eligible_services.some((k) => !services.has(k))) return bad(res, "One of the packages picked doesn't exist.");
    if (row.pricing_type === "per_section") {
      const keys = new Set();
      for (const s of row.sections) {
        if (!s || !/^[a-z0-9_]+$/.test(s.key || "") || !String(s.label || "").trim() || keys.has(s.key)) return bad(res, "Each section needs a unique key and a label.");
        if (s.sizes != null && (!Array.isArray(s.sizes) || s.sizes.some((z) => !SIZES.includes(z)))) return bad(res, "Section sizes must be compact, midsized or oversized.");
        keys.add(s.key);
      }
      if (!row.sections.length) return bad(res, "Add at least one section.");
      row.sections = row.sections.map((s) => ({ key: s.key, label: String(s.label).trim(), ...(s.sizes?.length ? { sizes: s.sizes } : {}) }));
    } else {
      row.sections = [];
    }
    if (row.photos_required && row.photos_min < 1) row.photos_min = 1;
    if (!row.photos_required) row.photos_min = 0;
    if (row.active && !minutesReady(row)) return bad(res, "Set the minutes for this add-on before switching it on.");

    let existing = null;
    if (input.id) {
      const { data, error } = await sb.from("add_ons").select(ADD_ON_COLUMNS).eq("id", input.id).maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: "Add-on not found" });
      existing = data;
    }
    const denied = addOnPriceDenied(admin?.admin, existing, row);
    if (denied) return res.status(403).json({ error: denied });

    let saved;
    if (input.id) {
      if (row.requires_key && existing.key === row.requires_key) return bad(res, "An add-on can't require itself.");
      const { data, error } = await sb.from("add_ons").update(row).eq("id", input.id).select(ADD_ON_COLUMNS).maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: "Add-on not found" });
      saved = data;
    } else {
      const key = String(input.key || row.name).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
      if (!key) return bad(res, "Name is required.");
      const { data, error } = await sb.from("add_ons").insert({ ...row, key }).select(ADD_ON_COLUMNS).single();
      if (error) {
        if (error.code === "23505") return bad(res, "An add-on with that name already exists.");
        throw error;
      }
      saved = data;
    }
    console.log("ADMIN_ADD_ON_SAVED", { key: saved.key, active: saved.active, by: admin?.admin?.id || null });
    return res.status(200).json({ add_on: saved });
  } catch (err) {
    if (err?.code === "23514") return bad(res, "Those settings aren't valid: check prices and minutes.");
    console.error("ADMIN_ADD_ONS_FAILED", { error: err?.message || err });
    return res.status(500).json({ error: "Server error" });
  }
}
