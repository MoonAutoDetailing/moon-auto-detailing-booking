import { google } from "googleapis";
import verifyAdmin from "../_verifyAdmin.js";
import { serviceClient, parseBody } from "../_staffAuth.js";
import { checkAvailability } from "../_availability.js";
import { withSignedUrls } from "../_jobs.js";
import { computeAddOns, eligibleAddOns } from "../../lib/addOns.js";
import {
  loadAddOnCatalog,
  loadBookingAddOns,
  recalcBookingAddOnTotals,
  addOnCalendarBlock,
  replaceAddOnBlock
} from "../_addOns.js";

/**
 * Add-ons on one booking, from admin.
 * GET  ?booking_id → { booking, add_ons, photos, available }   available = add-ons that fit its package
 * POST { action: "set", booking_id, add_ons: [{ key, quantity?, sections? }], force? }
 *        Replaces the booking's add-ons, re-prices it and moves the end time by the change in
 *        add-on minutes. If the job gets longer, the extra time is checked against the
 *        availability engine first (force: true books it anyway, like a manual time).
 * POST { action: "quote", booking_id, add_on_key, price, note? }  sets the price of a quote item.
 */

const LOCKED = ["completed", "cancelled", "denied", "no_show"];

function requireEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env ${name}`);
  return v;
}

function calendarClient() {
  const creds = JSON.parse(Buffer.from(requireEnv("GOOGLE_SERVICE_ACCOUNT_JSON"), "base64").toString("utf-8"));
  const auth = new google.auth.JWT({
    email: creds.client_email,
    key: creds.private_key.replace(/\\n/g, "\n"),
    scopes: ["https://www.googleapis.com/auth/calendar"]
  });
  return google.calendar({ version: "v3", auth });
}

async function loadBooking(sb, bookingId) {
  const { data, error } = await sb
    .from("bookings")
    .select(`id, status, scheduled_start, scheduled_end, google_event_id, base_price, travel_fee, total_price,
      discount_code, discount_percent, discount_amount, add_ons_total, add_ons_minutes, add_ons_quote_pending,
      service_variants:service_variant_id ( duration_minutes, vehicle_size, services:service_id ( category, level ) )`)
    .eq("id", bookingId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** Keeps the Google Calendar event in step (end time + the add-on block). Never throws. */
async function syncCalendar(booking, { endIso, lines, catalog }) {
  if (booking.status !== "confirmed" || !booking.google_event_id) return null;
  try {
    const calendar = calendarClient();
    const calendarId = requireEnv("GOOGLE_CALENDAR_ID").trim();
    const { data: event } = await calendar.events.get({ calendarId, eventId: booking.google_event_id });
    const requestBody = { description: replaceAddOnBlock(event?.description, addOnCalendarBlock(lines, catalog)) };
    if (endIso) requestBody.end = { dateTime: endIso };
    await calendar.events.patch({ calendarId, eventId: booking.google_event_id, requestBody });
    return null;
  } catch (err) {
    console.error("ADMIN_BOOKING_ADD_ONS_CALENDAR_FAILED", { bookingId: booking.id, error: err?.message || err });
    return "Saved, but the Google Calendar event couldn't be updated. Update it by hand.";
  }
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
      const bookingId = req.query?.booking_id;
      if (!bookingId) return res.status(400).json({ error: "Missing booking_id" });
      const booking = await loadBooking(sb, bookingId);
      if (!booking) return res.status(404).json({ error: "Booking not found" });
      const [lines, catalog, photoRes] = await Promise.all([
        loadBookingAddOns(sb, bookingId),
        loadAddOnCatalog(sb),
        sb.from("booking_photos").select("id, add_on_key, storage_path, created_at").eq("booking_id", bookingId).order("created_at")
      ]);
      if (photoRes.error) throw photoRes.error;
      const svc = booking.service_variants?.services || {};
      return res.status(200).json({
        booking: {
          id: booking.id,
          status: booking.status,
          vehicle_size: booking.service_variants?.vehicle_size || null,
          category: svc.category || null,
          level: svc.level ?? null,
          add_ons_total: booking.add_ons_total,
          add_ons_minutes: booking.add_ons_minutes,
          add_ons_quote_pending: booking.add_ons_quote_pending,
          total_price: booking.total_price,
          locked: LOCKED.includes(booking.status)
        },
        add_ons: lines,
        photos: await withSignedUrls(sb, photoRes.data || []),
        available: eligibleAddOns(catalog, svc.category, svc.level, { includeInactive: true })
      });
    }

    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const body = parseBody(req);
    const booking = await loadBooking(sb, body.booking_id);
    if (!booking) return res.status(404).json({ error: "Booking not found" });
    if (LOCKED.includes(booking.status)) return res.status(409).json({ error: "Add-ons can't be changed on a booking that is " + booking.status.replace("_", " ") + "." });
    const svc = booking.service_variants?.services || {};
    const catalog = await loadAddOnCatalog(sb);

    if (body.action === "quote") {
      const price = Number(body.price);
      if (!Number.isFinite(price) || price < 0 || price > 10000) return res.status(400).json({ error: "Enter a price of $0 or more." });
      const { data: row, error } = await sb
        .from("booking_add_ons")
        .update({ price: Math.round(price * 100) / 100, quote_note: body.note ? String(body.note).slice(0, 500) : null, quoted_at: new Date().toISOString() })
        .eq("booking_id", booking.id)
        .eq("add_on_key", String(body.add_on_key || ""))
        .eq("pricing_type", "quote")
        .select("id")
        .maybeSingle();
      if (error) throw error;
      if (!row) return res.status(404).json({ error: "That quote item isn't on this booking." });
      const totals = await recalcBookingAddOnTotals(sb, booking.id);
      const warning = await syncCalendar(booking, { lines: totals.lines, catalog });
      console.log("ADMIN_ADD_ON_QUOTED", { bookingId: booking.id, key: body.add_on_key, price, by: admin?.admin?.id || null });
      return res.status(200).json({ ok: true, ...totals, warning });
    }

    if (body.action !== "set") return res.status(400).json({ error: "Unknown action" });

    const result = computeAddOns(
      catalog,
      { category: svc.category, level: svc.level, vehicleSize: booking.service_variants?.vehicle_size, selections: body.add_ons || [] },
      { allowInactive: true }
    );
    if (!result.ok) return res.status(400).json({ error: result.errors[0] });

    // Prices already quoted stay put when the rest of the list changes.
    const existing = await loadBookingAddOns(sb, booking.id);
    const prior = new Map(existing.map((l) => [l.add_on_key, l]));
    const rows = result.lines.map((l) => {
      const old = prior.get(l.add_on_key);
      if (l.pricing_type === "quote" && old && old.price != null) {
        return { ...l, price: old.price, quote_note: old.quote_note, quoted_at: old.quoted_at, booking_id: booking.id };
      }
      return { ...l, booking_id: booking.id };
    });

    const oldMinutes = Number(booking.add_ons_minutes || 0);
    const oldEnd = new Date(booking.scheduled_end);
    const newEnd = new Date(oldEnd.getTime() + (result.minutes - oldMinutes) * 60000);
    const endChanged = newEnd.getTime() !== oldEnd.getTime();

    if (newEnd > oldEnd && !body.force && ["pending", "confirmed"].includes(booking.status)) {
      const free = await checkAvailability(oldEnd.toISOString(), newEnd.toISOString());
      if (!free) {
        return res.status(409).json({
          conflict: true,
          error: `These add-ons make the job ${result.minutes - oldMinutes} minutes longer, and that runs into another booking or calendar block.`
        });
      }
    }

    if (endChanged) {
      const { error: endErr } = await sb.from("bookings").update({ scheduled_end: newEnd.toISOString() }).eq("id", booking.id);
      if (endErr) {
        if (endErr.code === "23P01" || String(endErr.message || "").includes("bookings_no_overlap")) {
          return res.status(409).json({ conflict: true, error: "The longer job would overlap another booking." });
        }
        throw endErr;
      }
    }

    const { error: delErr } = await sb.from("booking_add_ons").delete().eq("booking_id", booking.id);
    if (delErr) throw delErr;
    if (rows.length) {
      const { error: insErr } = await sb.from("booking_add_ons").insert(rows);
      if (insErr) throw insErr;
    }
    const totals = await recalcBookingAddOnTotals(sb, booking.id);
    const warning = await syncCalendar(booking, { endIso: endChanged ? newEnd.toISOString() : null, lines: totals.lines, catalog });
    console.log("ADMIN_BOOKING_ADD_ONS_SET", { bookingId: booking.id, keys: rows.map((r) => r.add_on_key), minutes: result.minutes, forced: !!body.force, by: admin?.admin?.id || null });
    return res.status(200).json({ ok: true, ...totals, scheduled_end: newEnd.toISOString(), warning });
  } catch (err) {
    console.error("ADMIN_BOOKING_ADD_ONS_FAILED", { error: err?.message || err });
    return res.status(500).json({ error: "Server error" });
  }
}
