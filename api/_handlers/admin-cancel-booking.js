import { onBookingCancelled } from "../_subscriptions/cycleState.js";
import verifyAdmin from "../_verifyAdmin.js";
import { ensureCancellationFollowUpTask, reconcileCustomerLifecycle } from "../_crmWorkflow.js";
import { getCalendarClient, CALENDAR_READWRITE } from "../_googleCalendar.js";
import { getServiceClient, requireEnv } from "../_supabase.js";
import { sendBookingCancelledEmailCore } from "../../lib/email/sendBookingCancelledEmail.js";

// Optional sendEmail: true also sends the customer cancellation email after a successful
// cancel (what the admin page used to do with a second call). Email failure never fails the
// cancel; the response reports email_sent.
async function sendCancelledEmail(bookingId) {
  try {
    await sendBookingCancelledEmailCore(bookingId);
    return true;
  } catch (err) {
    console.error("admin-cancel-booking: cancel email failed", err);
    return false;
  }
}

async function deleteGoogleEvent(booking) {
  if (!booking.google_event_id) return;

  const calendar = getCalendarClient(CALENDAR_READWRITE);

  await calendar.events.delete({
    calendarId: requireEnv("GOOGLE_CALENDAR_ID").trim(),
    eventId: booking.google_event_id
  });
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-admin-session");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  try {
    await verifyAdmin(req);
  } catch (err) {
    console.error("admin-cancel-booking: auth failed", err.message);
    return res.status(401).json({ ok: false, error: "Unauthorized" });
  }

  try {
    const bookingId = String(req.body?.booking_id || req.body?.bookingId || "").trim();
    const sendEmail = req.body?.sendEmail === true;
    if (!bookingId) {
      return res.status(400).json({ ok: false, error: "Missing booking_id" });
    }

    const supabase = getServiceClient();

    const { data: booking, error: bookingError } = await supabase
      .from("bookings")
      .select("id, customer_id, status, google_event_id")
      .eq("id", bookingId)
      .maybeSingle();

    if (bookingError) throw bookingError;
    if (!booking) {
      return res.status(404).json({ ok: false, error: "Booking not found" });
    }

    if (booking.status === "cancelled") {
      await ensureCancellationFollowUpTask(supabase, booking.customer_id, booking.id);
      await reconcileCustomerLifecycle(supabase, booking.customer_id);
      if (sendEmail) {
        return res.status(200).json({ ok: true, already_cancelled: true, email_sent: await sendCancelledEmail(booking.id) });
      }
      return res.status(200).json({ ok: true, already_cancelled: true });
    }

    if (booking.google_event_id) {
      await deleteGoogleEvent(booking);
    }

    const { error: updateError } = await supabase
      .from("bookings")
      .update({
        status: "cancelled",
        google_event_id: null,
        google_event_html_link: null
      })
      .eq("id", bookingId);

    if (updateError) throw updateError;

    try {
      await onBookingCancelled(supabase, bookingId, { actor: "admin", businessInitiated: true });
    } catch (cycleErr) {
      console.error("[CYCLE_STATE] admin cancel failed", cycleErr);
    }

    await ensureCancellationFollowUpTask(supabase, booking.customer_id, booking.id);
    await reconcileCustomerLifecycle(supabase, booking.customer_id);
    if (sendEmail) {
      return res.status(200).json({ ok: true, email_sent: await sendCancelledEmail(booking.id) });
    }
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("admin-cancel-booking error:", err);
    return res.status(500).json({ ok: false, error: err.message || "Server error" });
  }
}
