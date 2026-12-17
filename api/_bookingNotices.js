// Shared steps behind the admin "Send reschedule link" flow. Used by the stand-alone
// endpoints (delete-calendar-event, send-reschedule-link-email) and by the one-call
// admin-request-reschedule flow, so both behave the same.
// Each function returns { status, body } exactly as its stand-alone endpoint responds.
import { sendRescheduleLinkEmailCore } from "../lib/email/sendRescheduleLinkEmail.js";
import { formatServiceName } from "../lib/email/_shared.js";
import { getCalendarClient, CALENDAR_READWRITE } from "./_googleCalendar.js";

// Deletes the booking's Google Calendar event and clears its event fields. Hard failure.
export async function deleteBookingCalendarEvent(supabase, bookingId) {
  try {
    const { data: booking, error } = await supabase
      .from("bookings")
      .select(`google_event_id, manage_token, customers ( full_name, email )`)
      .eq("id", bookingId)
      .single();

    if (error || !booking) {
      return { status: 404, body: { ok: false, message: "Booking not found" } };
    }
    if (!booking.google_event_id) {
      return { status: 400, body: { ok: false, message: "No google_event_id stored for this booking" } };
    }

    const calendar = getCalendarClient(CALENDAR_READWRITE);
    await calendar.events.delete({
      calendarId: process.env.GOOGLE_CALENDAR_ID.trim(),
      eventId: booking.google_event_id
    });

    // Clear Google event fields only (utility behavior)
    const { error: clearError } = await supabase
      .from("bookings")
      .update({ google_event_id: null, google_event_html_link: null })
      .eq("id", bookingId);

    if (clearError) {
      console.error("Failed clearing Google fields:", clearError);
      return { status: 500, body: { ok: false, message: "Failed clearing Google fields" } };
    }
    return { status: 200, body: { ok: true } };
  } catch (err) {
    console.error("DELETE CALENDAR ERROR:", err);
    return { status: 500, body: { ok: false, message: err.message || "Calendar deletion failed" } };
  }
}

// Emails the customer their link to pick a new time.
export async function sendRescheduleLinkForBooking(supabase, bookingId) {
  try {
    const { data: booking, error } = await supabase
      .from("bookings")
      .select(`
        id,
        manage_token,
        base_price,
        travel_fee,
        total_price,
        discount_code,
        discount_percent,
        discount_amount,
        customers:customer_id(full_name,email),
        service_variants:service_variant_id(
          price,
          services(category,level)
        )
      `)
      .eq("id", bookingId)
      .single();

    if (error || !booking) {
      return { status: 404, body: { error: "Booking not found" } };
    }

    const serviceLabel = formatServiceName(booking);

    if (!booking.manage_token) {
      console.error("[EMAIL] type=reschedule_link booking_id=" + booking.id + " status=failure missing_manage_token");
      return { status: 500, body: { ok: false, error: "Booking is missing manage token" } };
    }

    const emailResult = await sendRescheduleLinkEmailCore({
      email: booking.customers.email,
      fullName: booking.customers.full_name,
      manageToken: booking.manage_token,
      rescheduleToken: booking.manage_token,
      serviceLabel,
      price: booking.service_variants?.price ?? null,
      basePrice: booking.base_price ?? null,
      travelFee: booking.travel_fee ?? null,
      totalPrice: booking.total_price ?? null,
      discountCode: booking.discount_code ?? null,
      discountPercent: booking.discount_percent ?? null,
      discountAmount: booking.discount_amount ?? null
    });

    if (!emailResult?.success) {
      console.error("[EMAIL] type=reschedule_link booking_id=" + booking.id + " status=failure", emailResult?.error);
      return { status: 500, body: { ok: false, error: "Reschedule email failed" } };
    }

    console.log("[EMAIL] type=reschedule_link booking_id=" + booking.id + " status=success");
    return { status: 200, body: { ok: true, success: true } };
  } catch (err) {
    console.error(err);
    return { status: 500, body: { ok: false, error: err?.message || "Server error" } };
  }
}
