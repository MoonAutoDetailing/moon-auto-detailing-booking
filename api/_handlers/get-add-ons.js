import { serviceClient } from "../_staffAuth.js";
import { loadAddOnCatalog } from "../_addOns.js";

/**
 * GET → { add_ons: [...] } — the add-ons customers can pick right now (active only).
 * Public: the booking page uses it to draw the add-on step.
 */
export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  try {
    const catalog = await loadAddOnCatalog(serviceClient(), { activeOnly: true });
    return res.status(200).json({ add_ons: catalog });
  } catch (err) {
    console.error("GET_ADD_ONS_FAILED", { error: err?.message || err });
    return res.status(500).json({ error: "Could not load add-ons" });
  }
}
