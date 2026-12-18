import { rateLimit, refuseIfLimited } from "../_rateLimit.js";
import { getServiceClient } from "../_supabase.js";

/**
 * GET → { prices: [{ service_category, frequency, vehicle_size, price }] } — the per-visit
 * member price for each plan. Public: the plan sign-up page shows "first visit $X, then $Y
 * per visit". The first visit is always charged at the full service price.
 */
export default async function handler(req, res) {
  const rl = await rateLimit(req, { key: "get-subscription-prices", limit: 120, windowMs: 10 * 60 * 1000 });
  if (refuseIfLimited(res, rl)) return;
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  try {
    const { data, error } = await getServiceClient()
      .from("subscription_prices")
      .select("service_category, frequency, vehicle_size, price");
    if (error) throw error;
    return res.status(200).json({ prices: data || [] });
  } catch (err) {
    console.error("GET_SUBSCRIPTION_PRICES_FAILED", { error: err?.message || err });
    return res.status(500).json({ error: "Could not load plan prices" });
  }
}
