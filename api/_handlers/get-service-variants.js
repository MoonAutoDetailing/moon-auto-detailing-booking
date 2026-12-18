import { rateLimit, refuseIfLimited } from "../_rateLimit.js";
import { getServiceClient } from "../_supabase.js";

const COLUMNS = "id, vehicle_size, price, duration_minutes, service:services(category, level)";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Public service catalog for the booking page (replaces its direct Supabase read, so the
 * browser needs no Supabase key at all).
 *   GET                → { variants: [...] } active services only
 *   GET ?id=<variant>  → { variant } one service by id, active or not (reschedule links keep
 *                        the service that was booked)
 */
export default async function handler(req, res) {
  const rl = await rateLimit(req, { key: "get-service-variants", limit: 120, windowMs: 10 * 60 * 1000 });
  if (refuseIfLimited(res, rl)) return;
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  try {
    const sb = getServiceClient();
    const id = req.query?.id;
    if (id != null) {
      if (!UUID.test(String(id))) return res.status(400).json({ error: "Invalid service id" });
      const { data, error } = await sb.from("service_variants").select(COLUMNS).eq("id", id).maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: "Service not found" });
      return res.status(200).json({ variant: data });
    }
    const { data, error } = await sb.from("service_variants").select(COLUMNS).eq("active", true);
    if (error) throw error;
    return res.status(200).json({ variants: data || [] });
  } catch (err) {
    console.error("GET_SERVICE_VARIANTS_FAILED", { error: err?.message || err });
    return res.status(500).json({ error: "Could not load services" });
  }
}
