import { verifyBookingStaff } from "../_verifyAdmin.js";
import { getServiceClient } from "../_supabase.js";

export default async function handler(req, res) {
  try {
    await verifyBookingStaff(req); // employees book customers too (crew app)
  } catch (err) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const supabase = getServiceClient();

    const { data, error } = await supabase
      .from("service_variants")
      .select("id, vehicle_size, price, duration_minutes, service:services(category, level)")
      .eq("active", true)
      .order("vehicle_size", { ascending: true });

    if (error) throw error;

    return res.status(200).json({
      ok: true,
      service_variants: (data || []).map((v) => {
        const category = v.service?.category ?? null;
        const level = v.service?.level ?? null;
        return {
          service_variant_id: v.id,
          category,
          level,
          service_label: category ? `${category}${level != null ? ` Level ${level}` : ""}` : "Service",
          vehicle_size: v.vehicle_size,
          price: v.price,
          duration_minutes: v.duration_minutes
        };
      })
    });
  } catch (err) {
    console.error("admin-service-variants error:", err);
    return res.status(500).json({ ok: false, error: "Server error" });
  }
}
