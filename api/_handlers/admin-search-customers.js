import { verifyBookingStaff } from "../_verifyAdmin.js";
import { getServiceClient } from "../_supabase.js";
import { customerSearchFilter } from "../_searchFilter.js";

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
    const q = String(req.query.q || "").trim();
    if (!q) return res.status(200).json({ ok: true, customers: [] });

    const supabase = getServiceClient();

    const filter = customerSearchFilter(q);
    if (!filter) return res.status(200).json({ ok: true, customers: [] });
    const { data, error } = await supabase
      .from("customers")
      .select("id, full_name, email, phone")
      .or(filter)
      .order("full_name", { ascending: true })
      .limit(20);

    if (error) throw error;

    return res.status(200).json({
      ok: true,
      customers: (data || []).map((c) => ({
        id: c.id,
        full_name: c.full_name,
        email: c.email,
        phone: c.phone
      }))
    });
  } catch (err) {
    console.error("admin-search-customers error:", err);
    return res.status(500).json({ ok: false, error: "Server error" });
  }
}
