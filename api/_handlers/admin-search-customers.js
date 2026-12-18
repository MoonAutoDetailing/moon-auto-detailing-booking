import { verifyBookingStaff } from "../_verifyAdmin.js";
import { getServiceClient } from "../_supabase.js";
import { customerSearchFilter } from "../_searchFilter.js";
import { rateLimit, refuseIfLimited } from "../_rateLimit.js";

// Crew employees can look a customer up to book them, but not page through the whole list:
// 3+ characters, 10 matches at most, 60 searches per 10 minutes. Owners/managers are unchanged.
const EMPLOYEE_MIN_CHARS = 3;
const EMPLOYEE_MAX_RESULTS = 10;

export default async function handler(req, res) {
  let caller;
  try {
    caller = await verifyBookingStaff(req); // employees book customers too (crew app)
  } catch (err) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const q = String(req.query.q || "").trim();
    if (!q) return res.status(200).json({ ok: true, customers: [] });
    const isEmployee = caller?.admin?.role === "employee";
    if (isEmployee) {
      if (q.length < EMPLOYEE_MIN_CHARS) return res.status(200).json({ ok: true, customers: [] });
      const rl = await rateLimit(req, { key: "crew-customer-search", id: caller.admin.id, limit: 60, windowMs: 10 * 60 * 1000 });
      if (refuseIfLimited(res, rl, "Too many searches. Try again in a few minutes.")) return;
    }

    const supabase = getServiceClient();

    const filter = customerSearchFilter(q);
    if (!filter) return res.status(200).json({ ok: true, customers: [] });
    const { data, error } = await supabase
      .from("customers")
      .select("id, full_name, email, phone")
      .or(filter)
      .order("full_name", { ascending: true })
      .limit(isEmployee ? EMPLOYEE_MAX_RESULTS : 20);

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
