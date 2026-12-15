import verifyAdmin from "../_verifyAdmin.js";
import { createClient } from "@supabase/supabase-js";

export default async function handler(req, res) {
  console.log("admin-bookings: handler start");
  try {
    // 1) Verify admin session
   try {
  await verifyAdmin(req);
} catch (err) {
  console.error("admin-bookings: auth failed", err.message);
  return res.status(401).json({ error: "Unauthorized" });
}

    if (!process.env.SUPABASE_URL) {
  console.error("Missing SUPABASE_URL");
  return res.status(500).json({ error: "Missing SUPABASE_URL" });
}

if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Missing SUPABASE_SERVICE_ROLE_KEY");
  return res.status(500).json({ error: "Missing SUPABASE_SERVICE_ROLE_KEY" });
}

    // 2) Create Supabase SERVER client (service role key)
    const supabase = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY
    );

    // 3) Fetch pending and confirmed bookings with joined relations (read-only, safe to join)
    const { data, error } = await supabase
      .from("bookings")
      .select(`
  id,
  scheduled_start,
  scheduled_end,
  status,
  service_address,
  service_variant_id,
  google_event_id,
  google_event_html_link,
  base_price,
  travel_fee,
  total_price,
  discount_code,
  discount_percent,
  discount_amount,
  customer_notes,
  job_flag,
  crew_notes,
  add_ons_total,
  add_ons_minutes,
  add_ons_quote_pending,
  booking_add_ons ( add_on_key, name, pricing_type, quantity, sections, price, starting_price, minutes ),
  booked_by_staff:booked_by ( full_name ),
  job:job_completions ( started_at, completed_at, started_by_staff:started_by ( full_name ) ),

  customers:customer_id (
    full_name,
    email,
    phone
  ),

  vehicles:vehicle_id (
    vehicle_year,
    vehicle_make,
    vehicle_model,
    vehicle_size
  ),

  service_variants:service_variant_id (
    duration_minutes,
    price,
    services:service_id (
      category,
      level
    )
  )
`)
      .in("status", ["pending", "confirmed"])
      .order("scheduled_start", { ascending: true });

    if (error) {
  console.error("admin-bookings: supabase error", error);
  return res.status(500).json({ error: "Database query failed" });
}

   return res.status(200).json({ bookings: data });

  } catch (err) {
    console.error("ADMIN BOOKINGS ERROR:", err.message);
    res.status(500).json({ error: "Server error" });
  }
}
