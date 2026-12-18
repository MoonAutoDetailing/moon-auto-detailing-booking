import { rateLimit } from "../_rateLimit.js";
import { sendSubscriptionAccessLinkEmailCore } from "../../lib/email/sendSubscriptionAccessLinkEmail.js";
import { getServiceClient } from "../_supabase.js";

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

/**
 * Strip non-digits; normalize US leading 1 to 10-digit canonical.
 * Used for deterministic match with stored phone (may be formatted).
 */
function normalizePhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 11 && digits.charAt(0) === "1") {
    return digits.slice(1);
  }
  return digits;
}

/** Escape for Postgres ilike exact match (%, _, \ are special). */
function escapeIlike(value) {
  return String(value || "").replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

/**
 * Find customer_id(s) matching normalized email + phone.
 * Email: case-insensitive ilike (exact, escaped). Phone: normalized digits compared in code.
 */
async function findMatchingCustomerIds(supabase, normalizedEmail, normalizedPhone) {
  const escaped = escapeIlike(normalizedEmail);
  const { data: customers, error } = await supabase
    .from("customers")
    .select("id, email, phone")
    .ilike("email", escaped);

  if (error || !customers?.length) return [];
  const ids = customers
    .filter((c) => normalizePhone(c.phone) === normalizedPhone)
    .map((c) => c.id);
  return ids;
}

/**
 * All plans this customer can open: every non-cancelled subscription with a valid portal link
 * (activation booking manage_token), or the newest cancelled one if that's all there is.
 * Returns [{ subscription, manageToken, vehicleLabel }] (newest first).
 */
async function findRecoverableSubscriptionsForCustomers(supabase, customerIds) {
  if (!customerIds?.length) return [];

  const { data: subscriptions, error: subErr } = await supabase
    .from("subscriptions")
    .select("id, status, activation_booking_id, created_at, vehicles:vehicle_id(vehicle_year, vehicle_make, vehicle_model)")
    .in("customer_id", customerIds)
    .order("created_at", { ascending: false });

  if (subErr || !subscriptions?.length) return [];

  const live = subscriptions.filter((s) => s.status !== "cancelled");
  const candidates = live.length ? live : subscriptions.slice(0, 1);
  const found = [];
  for (const sub of candidates) {
    if (!sub.activation_booking_id) continue;
    const { data: booking, error: bookErr } = await supabase
      .from("bookings")
      .select("id, manage_token")
      .eq("id", sub.activation_booking_id)
      .maybeSingle();
    if (bookErr || !booking?.manage_token) continue;
    const v = sub.vehicles || {};
    const vehicleLabel = [v.vehicle_year, v.vehicle_make, v.vehicle_model].filter(Boolean).join(" ");
    found.push({ subscription: sub, manageToken: booking.manage_token, vehicleLabel });
  }
  if (!found.length) {
    console.warn("[request-subscription-access] customer match but no recoverable subscription (missing activation_booking_id or manage_token)");
  }
  return found;
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const rl = await rateLimit(req, {
    key: "request-subscription-access",
    limit: 5,
    windowMs: 15 * 60 * 1000
  });
  if (!rl.allowed) {
    res.setHeader("Retry-After", String(rl.retryAfterSeconds));
    return res.status(429).json({
      ok: true,
      message: "Too many attempts. Please try again in a few minutes."
    });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const emailRaw = body.email;
    const phoneRaw = body.phone;
    const normalizedEmail = normalizeEmail(emailRaw);
    const normalizedPhone = normalizePhone(phoneRaw);

    if (!normalizedEmail || !normalizedPhone) {
      return res.status(200).json({ ok: true });
    }
    // At most 3 link emails per address per hour; the reply is the same either way.
    const perEmail = await rateLimit(req, { key: "subscription-access-email", id: normalizedEmail, limit: 3, windowMs: 60 * 60 * 1000 });
    if (!perEmail.allowed) return res.status(200).json({ ok: true });

    const supabase = getServiceClient();

    const customerIds = await findMatchingCustomerIds(supabase, normalizedEmail, normalizedPhone);
    const plans = await findRecoverableSubscriptionsForCustomers(supabase, customerIds);

    if (plans.length) {
      try {
        const { data: subWithCustomer } = await supabase
          .from("subscriptions")
          .select("customers:customer_id(email)")
          .eq("id", plans[0].subscription.id)
          .maybeSingle();
        const toEmail = subWithCustomer?.customers?.email || normalizedEmail;
        await sendSubscriptionAccessLinkEmailCore(toEmail, plans);
      } catch (err) {
        console.warn("[request-subscription-access] send failed:", err?.message || err);
      }
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("request-subscription-access error:", err);
    return res.status(200).json({ ok: true });
  }
}
