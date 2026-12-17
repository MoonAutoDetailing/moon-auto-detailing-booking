import verifyAdmin from "../_verifyAdmin.js";
import { deleteBookingCalendarEvent } from "../_bookingNotices.js";
import { getServiceClient } from "../_supabase.js";

// POST { bookingId } → deletes the booking's Google Calendar event (hard failure) and clears
// its event fields. The admin page now does this through
// admin-request-reschedule { withCalendarAndEmail: true }; this endpoint is kept as is.
export default async function handler(req, res) {
  try {
    await verifyAdmin(req);
  } catch (err) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false });
  }

  try {
    const { bookingId } = req.body;
    if (!bookingId) {
      return res.status(400).json({ ok: false, message: "Missing bookingId" });
    }
    const { status, body } = await deleteBookingCalendarEvent(getServiceClient(), bookingId);
    return res.status(status).json(body);
  } catch (err) {
    console.error("DELETE CALENDAR ERROR:", err);
    return res.status(500).json({ ok: false, message: err.message || "Calendar deletion failed" });
  }
}
