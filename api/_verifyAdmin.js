// IMPORTANT:
// This file uses DEFAULT EXPORT.
// All API routes must import like:
// import verifyAdmin from "./_verifyAdmin.js";
//
// Accepts two session formats in the x-admin-session header:
//   * v2 team tokens (api/_staffAuth.js) for owner and manager accounts — employees are rejected;
//   * the legacy shared-password token "<expires>.<sig>", refused unless LEGACY_ADMIN_LOGIN=on.
// Returns { ok: true, admin: { id, name, role } } — callers use admin.id for created_by /
// recorded_by.

import crypto from "crypto";
import { ADMIN_ROLES, isStaffToken, verifyStaff, AuthError, getSessionToken } from "./_staffAuth.js";
import { requireEnv } from "./_supabase.js";

// The shared owner password is retired (S6): off unless LEGACY_ADMIN_LOGIN=on is set in
// Vercel, which is only an emergency way back in.
export function legacyLoginEnabled() {
  return String(process.env.LEGACY_ADMIN_LOGIN || "").toLowerCase() === "on";
}

function verifyLegacyToken(token) {
  const SESSION_SECRET = requireEnv("SESSION_SECRET");

  const parts = token.split(".");
  if (parts.length !== 2) throw new Error("Invalid token format");

  const [payload, signature] = parts;

  // Recreate signature
  const expectedSig = crypto
    .createHmac("sha256", SESSION_SECRET)
    .update(payload)
    .digest("hex");

  const a = Buffer.from(String(signature || ""), "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error("Invalid signature");
  }

  const expires = Number(payload);
  if (!expires || Date.now() > expires) {
    throw new Error("Session expired");
  }
}

export default async function verifyAdmin(req) {
  const token = req.headers["x-admin-session"];
  if (!token) throw new Error("Missing admin session");

  if (isStaffToken(token)) {
    const staff = await verifyStaff(req);
    if (!ADMIN_ROLES.includes(staff.role)) throw new AuthError("Forbidden", 403);
    return { ok: true, admin: { id: staff.id, name: staff.full_name, role: staff.role } };
  }

  if (!legacyLoginEnabled()) throw new Error("Legacy admin login disabled");
  verifyLegacyToken(token);
  return { ok: true, admin: { id: "legacy-admin", name: "Owner (shared password)", role: "owner" } };
}

/**
 * For the endpoints behind booking a customer (search customers, their vehicles, services,
 * add a customer or vehicle): any active team member, employees included, from the crew app
 * (x-staff-session) or the admin; otherwise the usual admin check (legacy owner login).
 */
export async function verifyBookingStaff(req) {
  const token = getSessionToken(req);
  if (isStaffToken(token)) {
    const staff = await verifyStaff(req);
    return { ok: true, admin: { id: staff.id, name: staff.full_name, role: staff.role } };
  }
  return verifyAdmin(req);
}
