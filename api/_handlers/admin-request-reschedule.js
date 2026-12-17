import verifyAdmin from "../_verifyAdmin.js";
import { serviceClient, parseBody } from "../_staffAuth.js";
import { deleteBookingCalendarEvent, sendRescheduleLinkForBooking } from "../_bookingNotices.js";

/**
 * POST { bookingId } → marks the booking reschedule_requested.
 *
 * POST { bookingId, withCalendarAndEmail: true } → the whole "Send reschedule link" flow in
 * one call, same order and stop-on-failure rules the admin page used:
 *   1. delete the Google Calendar event, if the booking has one
 *   2. mark the booking reschedule_requested
 *   3. email the customer their reschedule link
 * A failed step stops the flow and the response says which step: { ok:false, step, error }.
 */
export default async function handler(req, res) {
  try {
    await verifyAdmin(req);
  } catch (err) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  try {
    const body = parseBody(req);
    const { bookingId } = body;
    if (!bookingId) return res.status(400).json({ error: "Missing bookingId" });
    const full = body.withCalendarAndEmail === true;
    const sb = serviceClient();

    if (full) {
      const { data: current, error: loadError } = await sb
        .from("bookings")
        .select("id, google_event_id")
        .eq("id", bookingId)
        .maybeSingle();
      if (loadError) throw loadError;
      if (!current) return res.status(404).json({ ok: false, step: "calendar", error: "Booking not found" });
      if (current.google_event_id) {
        const del = await deleteBookingCalendarEvent(sb, bookingId);
        if (del.status !== 200 || !del.body.ok) {
          return res.status(del.status === 200 ? 500 : del.status)
            .json({ ok: false, step: "calendar", error: del.body.message || "Calendar deletion failed" });
        }
      }
    }

    const { data, error } = await sb
      .from("bookings")
      .update({ status: "reschedule_requested" })
      .eq("id", bookingId)
      .in("status", ["pending", "confirmed"])
      .select("id, status")
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      return res.status(409).json(full
        ? { ok: false, step: "status", error: "Booking is not pending or confirmed" }
        : { error: "Booking is not pending or confirmed" });
    }

    if (full) {
      const mail = await sendRescheduleLinkForBooking(sb, bookingId);
      if (mail.status !== 200 || mail.body.ok === false) {
        return res.status(mail.status === 200 ? 500 : mail.status)
          .json({ ok: false, step: "email", booking: data, error: mail.body.error || mail.body.message || "Reschedule email failed" });
      }
      return res.status(200).json({ ok: true, booking: data, email_sent: true });
    }
    return res.status(200).json({ ok: true, booking: data });
  } catch (err) {
    console.error("admin-request-reschedule error:", err);
    return res.status(500).json({ error: "Server error" });
  }
}
