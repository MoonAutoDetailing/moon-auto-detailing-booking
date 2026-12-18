import { rateLimit, refuseIfLimited } from "../_rateLimit.js";
import { validateCustomerReschedule } from "../_subscriptions/cycleState.js";
import { sendRescheduleSubmittedEmailCore } from "../../lib/email/sendRescheduleSubmittedEmail.js";
import { formatServiceName } from "../../lib/email/_shared.js";
import { getServiceClient } from "../_supabase.js";
import { validateBookingSlot, effectiveDurationMinutes } from "../_validateBookingSlot.js";
import { businessDayOf, parseInstant } from "../_bookingRules.js";

const supabase = getServiceClient();

export default async function handler(req, res) {
  const rl = await rateLimit(req, { key: "token-action", limit: 20, windowMs: 10 * 60 * 1000 });
  if (refuseIfLimited(res, rl)) return;
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    // The end time sent by the page is ignored; it is worked out from the service below.
    const { token, start: startRaw } = req.body || {};

    if (!token || !startRaw) {
      return res.status(400).json({ error: "Missing required fields" });
    }
    const startDate = parseInstant(startRaw);
    if (!startDate) {
      return res.status(400).json({ error: "That time isn't valid. Please pick a time on the calendar." });
    }

    // The reschedule link's token is the only proof the caller owns the booking; never
    // trust a booking id from the client. Only bookings a customer was sent a reschedule
    // link for (status reschedule_requested) can be moved here.
    const { data: owned, error: ownedErr } = await supabase
      .from("bookings")
      .select("id, status, scheduled_start, scheduled_end, service_address, add_ons_minutes, google_event_id, service_variant:service_variant_id(duration_minutes, vehicle_size, service:services(category, level))")
      .eq("manage_token", token)
      .maybeSingle();

    if (ownedErr || !owned || owned.status !== "reschedule_requested") {
      return res.status(404).json({ error: "Invalid or expired reschedule link." });
    }

    const bookingId = owned.id;
    const start = startDate.toISOString();

    // Maintenance plan bookings must stay inside their cycle window.
    const cycleCheck = await validateCustomerReschedule(supabase, bookingId, start);
    if (!cycleCheck.ok) {
      return res.status(400).json({ error: cycleCheck.message });
    }

    // Same rules as a new booking: open day and hours, not in the past, no overlap, the
    // 120-minute rule and travel. The job keeps its service and add-on time.
    const minutes = await effectiveDurationMinutes(supabase, owned.service_variant, owned.add_ons_minutes, businessDayOf(startDate));
    if (minutes == null) {
      return res.status(400).json({ error: "This booking can't be rescheduled online. Please contact us." });
    }
    const slot = await validateBookingSlot(supabase, {
      start: startDate,
      durationMinutes: minutes,
      serviceAddress: owned.service_address,
      excludeBookingId: bookingId,
      excludeEventId: owned.google_event_id || null
    });
    if (!slot.ok) {
      return res.status(slot.statusCode).json({ error: slot.message });
    }
    const end = slot.end.toISOString();

    // Update booking time and reset lifecycle
    const { error } = await supabase
      .from("bookings")
      .update({
        scheduled_start: start,
        scheduled_end: end,
        status: "pending",
        google_event_id: null,
        google_event_html_link: null
      })
      .eq("id", bookingId);

    if (error) {
      if (error.code === "23P01" || String(error.message || "").includes("bookings_no_overlap")) {
        return res.status(409).json({ error: "Time slot no longer available." });
      }
      console.error("Reschedule update failed:", error);
      return res.status(500).json({ error: "Failed to update booking" });
    }
    
    // Fetch booking + snapshot pricing for notification
const { data: booking, error: bookingErr } = await supabase
  .from("bookings")
  .select(`
    manage_token,
    base_price,
    travel_fee,
    total_price,
    discount_code,
    discount_percent,
    discount_amount,
    customers(full_name,email),
    service_variants:service_variant_id(
  price,
  services(category,level)
)
  `)
  .eq("id", bookingId)
  .single();

if (bookingErr || !booking) {
  console.error("Failed to load booking after reschedule:", bookingErr);
  return res.status(500).json({ error: "Failed to load booking" });
}

// Send "reschedule submitted" email (must succeed or roll back)
const serviceLabel = formatServiceName(booking);

const emailResult = await sendRescheduleSubmittedEmailCore({
  email: booking.customers.email,
  fullName: booking.customers.full_name,
  newStart: start,
  newEnd: end,
  serviceLabel,
  price: booking.service_variants?.price ?? null,
  basePrice: booking.base_price ?? null,
  travelFee: booking.travel_fee ?? null,
  totalPrice: booking.total_price ?? null,
  discountCode: booking.discount_code ?? null,
  discountPercent: booking.discount_percent ?? null,
  discountAmount: booking.discount_amount ?? null,
  manageToken: booking.manage_token
});

if (!emailResult?.success) {
  console.error("Reschedule submitted email failed:", emailResult?.error);
  await supabase
    .from("bookings")
    .update({
      status: "reschedule_requested",
      scheduled_start: owned.scheduled_start,
      scheduled_end: owned.scheduled_end
    })
    .eq("id", bookingId);
  return res.status(500).json({ error: "Email failed; action rolled back" });
}

   return res.status(200).json({
  success: true,
  rescheduled: true,
  bookingId,
  manage_token: booking.manage_token
});

  } catch (err) {
    console.error("submit-reschedule error:", err);
    return res.status(500).json({ error: "Server error" });
  }
}
