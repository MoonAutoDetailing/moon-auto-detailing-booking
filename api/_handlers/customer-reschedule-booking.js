import { rateLimit, refuseIfLimited } from "../_rateLimit.js";
import { sendRescheduleLinkEmailCore } from "../../lib/email/sendRescheduleLinkEmail.js";
import { formatServiceName } from "../../lib/email/_shared.js";
import { getCalendarClient, CALENDAR_READWRITE } from "../_googleCalendar.js";
import { getServiceClient, requireEnv } from "../_supabase.js";

const WITHIN_24_HOURS_RESPONSE = {
  ok: false,
  code: "WITHIN_24_HOURS",
  message: "Because your appointment is within 24 hours, online cancellations or reschedule requests are no longer available. Please call or text Darren at (518) 496-3691 to request a cancellation or reschedule."
};

export default async function handler(req, res) {
  let body = req.body;
  if (!body) {
    try {
      body = await new Promise((resolve, reject) => {
        let data = "";
        req.on("data", chunk => (data += chunk));
        req.on("end", () => resolve(JSON.parse(data || "{}")));
        req.on("error", reject);
      });
    } catch (err) {
      console.error("Failed to parse JSON body", err);
      return res.status(400).json({ message: "Invalid JSON body" });
    }
  }

  const token = body.token || body.manage_token;

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  const rl = await rateLimit(req, { key: "token-action", limit: 20, windowMs: 10 * 60 * 1000 });
  if (refuseIfLimited(res, rl)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  try {
    if (!token) return res.status(400).json({ message: "Missing token" });
    const perLink = await rateLimit(req, { key: "reschedule-link-email", id: token, limit: 5, windowMs: 60 * 60 * 1000 });
    if (refuseIfLimited(res, perLink, "Too many requests for this booking. Please try again later.")) return;

    const supabase = getServiceClient();

    // =========================
    // 1) Fetch booking
    // =========================
    const { data: booking, error } = await supabase
      .from("bookings")
      .select("id, google_event_id, status, scheduled_start, customer_id, service_variant_id, manage_token, base_price, travel_fee, total_price, discount_code, discount_percent, discount_amount")
      .eq("manage_token", token)
      .single();

    if (error || !booking) {
      console.error("RESCHEDULE LOOKUP FAILED", {
        tokenType: typeof token,
        tokenLength: token ? String(token).length : null,
        error,
        hasBooking: !!booking
      });
      return res.status(404).json({ message: "Booking not found" });
    }

    // Only an open booking can be moved online. A cancelled, denied, completed or no-show
    // booking must not come back to life through its old link.
    if (!["pending", "confirmed", "reschedule_requested"].includes(booking.status)) {
      console.log("[MANAGE_BOOKING] customer_reschedule_blocked_status booking_id=" + booking.id + " status=" + booking.status);
      return res.status(409).json({ ok: false, code: "NOT_RESCHEDULABLE", message: "This booking can't be rescheduled online. Please call or text Darren at (518) 496-3691." });
    }

    const hoursUntilService = (new Date(booking.scheduled_start).getTime() - Date.now()) / (1000 * 60 * 60);
    if (Number.isFinite(hoursUntilService) && hoursUntilService <= 24) {
      console.log("[MANAGE_BOOKING] customer_reschedule_blocked_within_24 booking_id=" + booking.id);
      return res.status(409).json(WITHIN_24_HOURS_RESPONSE);
    }

   if (booking.status === "reschedule_requested") {
  // Re-send reschedule link email (don’t dead-end the customer)
  try {
    const { data: customer, error: customerErr } = await supabase
      .from("customers")
      .select("full_name, email")
      .eq("id", booking.customer_id)
      .single();

    if (customerErr || !customer?.email) {
      console.error("RESCHEDULE FLOW — missing customer email", { bookingId: booking.id, customerId: booking.customer_id, customerErr });
      return res.status(500).json({ message: "Email failed; action rolled back" });
    }

    const { data: variantRow, error: variantErr } = await supabase
      .from("service_variants")
      .select("price, service:services(category,level)")
      .eq("id", booking.service_variant_id)
      .single();

    const serviceLabel = formatServiceName({
      service_variant: { service: variantRow?.service }
    });

    const price = variantRow?.price ?? null;

    console.log("RESCHEDULE FLOW — about to send reschedule email", {
      bookingId: booking.id,
      customerEmail: customer.email
    });
    const emailResult = await sendRescheduleLinkEmailCore({
      email: customer.email,
      fullName: customer.full_name,
      manageToken: booking.manage_token,
      rescheduleToken: booking.manage_token,
      serviceLabel,
      price,
      basePrice: booking.base_price ?? null,
      travelFee: booking.travel_fee ?? null,
      totalPrice: booking.total_price ?? null,
      discountCode: booking.discount_code ?? null,
      discountPercent: booking.discount_percent ?? null,
      discountAmount: booking.discount_amount ?? null
    });
    console.log("RESCHEDULE FLOW — email function returned", emailResult);

    if (!emailResult?.success) {
      return res.status(500).json({ message: "Email failed; action rolled back" });
    }
  } catch (err) {
    console.error("Reschedule re-send failed:", err);
    return res.status(500).json({ message: "Email failed; action rolled back" });
  }

  return res.status(200).json({
    message: "Reschedule link sent. Please check your email to pick a new time."
  });
}

    // =========================
    // 2) Remove calendar event
    // =========================
    if (booking.google_event_id) {
      const calendar = getCalendarClient(CALENDAR_READWRITE);

      try {
        await calendar.events.delete({
          calendarId: requireEnv("GOOGLE_CALENDAR_ID").trim(),
          eventId: booking.google_event_id
        });
      } catch (err) {
        console.error("Calendar delete warning:", err.message);
      }
    }

    // =========================
    // 3) Update booking status
    // =========================
    const { error: updateError } = await supabase
  .from("bookings")
  .update({
    status: "reschedule_requested",
    google_event_id: null,
    google_event_html_link: null
  })
  .eq("id", booking.id);

    if (updateError) {
      console.error("SUPABASE UPDATE FAILED", updateError);
      return res.status(500).json({ message: "Database update failed" });
    }

    // 4) Send reschedule email (must succeed or roll back)
try {
  const { data: customer, error: customerErr } = await supabase
    .from("customers")
    .select("full_name, email")
    .eq("id", booking.customer_id)
    .single();

  if (customerErr || !customer?.email) {
    console.error("RESCHEDULE FLOW — missing customer email", { bookingId: booking.id, customerId: booking.customer_id, customerErr });
    await supabase
      .from("bookings")
      .update({ status: booking.status })
      .eq("id", booking.id);
    return res.status(500).json({ message: "Email failed; action rolled back" });
  }

  const { data: variantRow, error: variantErr } = await supabase
    .from("service_variants")
    .select("price, service:services(category,level)")
    .eq("id", booking.service_variant_id)
    .single();

  const serviceLabel = formatServiceName({
    service_variant: { service: variantRow?.service }
  });

  const price = variantRow?.price ?? null;

  console.log("RESCHEDULE FLOW — about to send reschedule email", {
    bookingId: booking.id,
    customerEmail: customer.email
  });
  const emailResult = await sendRescheduleLinkEmailCore({
    email: customer.email,
    fullName: customer.full_name,
    manageToken: booking.manage_token,
    rescheduleToken: booking.manage_token,
    serviceLabel,
    price,
    basePrice: booking.base_price ?? null,
    travelFee: booking.travel_fee ?? null,
    totalPrice: booking.total_price ?? null,
    discountCode: booking.discount_code ?? null,
    discountPercent: booking.discount_percent ?? null,
    discountAmount: booking.discount_amount ?? null
  });
  console.log("RESCHEDULE FLOW — email function returned", emailResult);

  if (!emailResult?.success) {
    console.error("Reschedule email failed:", emailResult?.error);
    await supabase
      .from("bookings")
      .update({ status: booking.status })
      .eq("id", booking.id);
    return res.status(500).json({ message: "Email failed; action rolled back" });
  }
} catch (err) {
  console.error("Reschedule email failed:", err);
  await supabase
    .from("bookings")
    .update({ status: booking.status })
    .eq("id", booking.id);
  return res.status(500).json({ message: "Email failed; action rolled back" });
}

    return res.status(200).json({
  message: "Reschedule started. Please check your email to pick a new time."
});

  } catch (err) {
    console.error("customer-reschedule-booking error:", err);
    return res.status(500).json({ message: "Server error" });
  }
}
