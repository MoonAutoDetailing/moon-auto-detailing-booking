import { rateLimit, refuseIfLimited } from "../_rateLimit.js";
import { getServiceClient } from "../_supabase.js";

const supabase = getServiceClient();

export default async function handler(req, res) {
  const rl = await rateLimit(req, { key: "token-read", limit: 60, windowMs: 10 * 60 * 1000 });
  if (refuseIfLimited(res, rl)) return;
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const { token } = req.query;

    if (!token) {
      return res.status(400).json({ error: "Missing token" });
    }

    // Fetch booking + customer info
    const { data, error } = await supabase
  .from("bookings")
  .select(`
    id,
    status,
    service_variant_id,
    service_address,
    add_ons_minutes,
    customers:customer_id (
      full_name,
      email,
      phone,
      address
    ),
    vehicles:vehicle_id (
      vehicle_size,
      vehicle_year,
      vehicle_make,
      vehicle_model,
      license_plate
    )
  `)
.eq("manage_token", token)
  .single();

    if (error || !data) {
      return res.status(404).json({ error: "Booking not found" });
    }

    return res.status(200).json({ booking: data });

  } catch (err) {
    console.error("get-booking-by-token error:", err);
    return res.status(500).json({ error: "Server error" });
  }
}
