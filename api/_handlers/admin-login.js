import crypto from "crypto";
import { requireEnv } from "../_supabase.js";
import { rateLimit } from "../_rateLimit.js";
import { legacyLoginEnabled } from "../_verifyAdmin.js";

// Constant-time compare so response time does not reveal how much of a guess was right.
function samePassword(given, expected) {
  const a = crypto.createHash("sha256").update(String(given), "utf8").digest();
  const b = crypto.createHash("sha256").update(String(expected), "utf8").digest();
  return crypto.timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  console.log("admin-login: handler start");

  try {
    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }

    // Shared-password login: same guess limit as staff-login.
    const limit = await rateLimit(req, { key: "admin-login", limit: 10, windowMs: 15 * 60 * 1000 });
    if (!limit.allowed) {
      res.setHeader("Retry-After", String(limit.retryAfterSeconds));
      return res.status(429).json({ error: "Too many attempts. Try again in a few minutes." });
    }

    // Tokens from this login are refused when LEGACY_ADMIN_LOGIN=off, so don't issue them.
    if (!legacyLoginEnabled()) {
      return res.status(403).json({ error: "Shared password login is turned off. Sign in with your email." });
    }

    const ADMIN_PASSWORD = requireEnv("ADMIN_PASSWORD");
    const SESSION_SECRET = requireEnv("SESSION_SECRET");

    // Safely parse JSON body (Vercel-safe)
    let body = req.body;
    if (!body || typeof body === "string") {
      try {
        body = JSON.parse(body || "{}");
      } catch {
        body = {};
      }
    }

    const password = body.password;
    if (!password) {
      return res.status(400).json({ error: "Missing password" });
    }

    if (!samePassword(password, ADMIN_PASSWORD)) {
      console.log("admin-login: wrong password");
      return res.status(401).json({ error: "Unauthorized" });
    }

    // Create token (8 hour expiry)
    const expires = Date.now() + 1000 * 60 * 60 * 8;
    const payload = String(expires);

    const signature = crypto
      .createHmac("sha256", SESSION_SECRET)
      .update(payload)
      .digest("hex");

    const token = `${payload}.${signature}`;

    console.log("admin-login: success");
    return res.status(200).json({ token });

  } catch (err) {
    console.error("admin-login: FATAL", err);
    return res.status(500).json({ error: "Server error" });
  }
}
