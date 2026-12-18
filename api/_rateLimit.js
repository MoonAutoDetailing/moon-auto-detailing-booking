import crypto from "crypto";
import { getServiceClient } from "./_supabase.js";

// Rate limits that hold across serverless instances.
// Each hit is counted in Postgres (public.rate_limit_hit, fixed window). A per-instance Map is
// still checked first (cheap, and it stops a burst before it reaches the database), and it is
// the fallback if the database can't be reached, so a database hiccup never blocks a customer.
// Keys are "<name>:<sha256 of the ip or id>": raw IPs and emails are never stored.

const buckets = new Map();

export function getIp(req) {
  const xff = req?.headers?.["x-forwarded-for"];
  if (typeof xff === "string" && xff.length) return xff.split(",")[0].trim();
  return req?.socket?.remoteAddress || "unknown";
}

function hash(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex").slice(0, 32);
}

function memoryHit(bucketKey, limit, windowMs) {
  const now = Date.now();
  const filtered = (buckets.get(bucketKey) || []).filter((ts) => ts > now - windowMs);
  if (filtered.length >= limit) {
    buckets.set(bucketKey, filtered);
    return { allowed: false, retryAfterSeconds: Math.ceil(Math.max(0, filtered[0] + windowMs - now) / 1000) };
  }
  filtered.push(now);
  buckets.set(bucketKey, filtered);
  return { allowed: true, retryAfterSeconds: 0 };
}

/**
 * Count one hit. By default the caller is identified by IP; pass `id` (an email, staff id,
 * token…) to count per account instead. Resolves to { allowed, retryAfterSeconds }.
 */
export async function rateLimit(req, { key, limit, windowMs, id }) {
  const subject = id != null && id !== "" ? `id:${String(id).toLowerCase()}` : `ip:${getIp(req)}`;
  const bucketKey = `${key}:${hash(subject)}`;

  const local = memoryHit(bucketKey, limit, windowMs);
  if (!local.allowed) return local;

  try {
    const { data, error } = await getServiceClient().rpc("rate_limit_hit", {
      p_key: bucketKey,
      p_limit: limit,
      p_window_seconds: Math.ceil(windowMs / 1000)
    });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row.allowed !== "boolean") throw new Error("unexpected rate_limit_hit result");
    return { allowed: row.allowed, retryAfterSeconds: row.allowed ? 0 : Math.max(1, Number(row.retry_after_seconds) || 1) };
  } catch (err) {
    console.error("RATE_LIMIT_STORE_FAILED", { key, message: err?.message || String(err) });
    return local;
  }
}

/**
 * Check several limits (e.g. per IP and per email); stops at the first one that says no.
 * Every limit that is checked counts the hit.
 */
export async function rateLimitAll(req, limits) {
  for (const l of limits) {
    const r = await rateLimit(req, l);
    if (!r.allowed) return r;
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

/** Send the standard 429 reply. Returns true when the request was refused. */
export function refuseIfLimited(res, result, message = "Too many requests. Please try again in a few minutes.") {
  if (result.allowed) return false;
  if (typeof res.setHeader === "function") res.setHeader("Retry-After", String(result.retryAfterSeconds));
  res.status(429).json({ ok: false, error: message, message });
  return true;
}
