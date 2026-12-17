import { sendRescheduleLinkForBooking } from "../_bookingNotices.js";
import { getServiceClient } from "../_supabase.js";

// POST { bookingId } → emails the customer their reschedule link. Admin login required
// (ADMIN_REQUIRED in api/router.js). The admin page now does this in one call through
// admin-request-reschedule { withCalendarAndEmail: true }; this endpoint is kept as is.
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const supabase = getServiceClient();
    const { bookingId } = req.body;
    if (!bookingId) {
      return res.status(400).json({ error: "Missing bookingId" });
    }
    const { status, body } = await sendRescheduleLinkForBooking(supabase, bookingId);
    return res.status(status).json(body);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ ok: false, error: err?.message || "Server error" });
  }
}
