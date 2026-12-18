import { rateLimit, refuseIfLimited } from "../_rateLimit.js";
import { checkAvailability } from "../_availability.js";
import { parseInstant } from "../_bookingRules.js";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  const rl = await rateLimit(req, { key: "check-availability", limit: 60, windowMs: 10 * 60 * 1000 });
  if (refuseIfLimited(res, rl)) return;
  if (req.method !== "POST") return res.status(405).end();

  try {
    const { start, end } = req.body || {};
    const s = parseInstant(start);
    const e = parseInstant(end);
    // One job at a time: valid times, start first, at most a day long.
    if (!s || !e || !(e > s) || e - s > 24 * 3600000) {
      return res.status(400).json({ available: false });
    }

    const isAvailable = await checkAvailability(start, end);
    return res.status(200).json({ available: isAvailable });

  } catch (err) {
    console.error("availability check error:", err);
    return res.status(500).json({ available: false });
  }
}
