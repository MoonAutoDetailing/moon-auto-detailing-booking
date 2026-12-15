import crypto from "crypto";
import { rateLimit } from "../_rateLimit.js";
import { serviceClient, parseBody } from "../_staffAuth.js";
import { PHOTO_BUCKET } from "../_jobs.js";
import { isUuid, requestPhotoPath, REQUEST_PHOTO_TYPES } from "../_addOns.js";

/**
 * Customer photos for a booking request (spot removal, pet hair, mold, scratches, paint
 * correction quote). The booking doesn't exist yet, so the page makes a random draft id and
 * every photo goes under requests/<draft_id>/. create-booking checks the files and links them.
 *
 * POST { draft_id, content_type } → { path, upload_url }; the page PUTs the file to upload_url.
 * The bucket is private and capped at 10 MB per file.
 */
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const rl = rateLimit(req, { key: "booking-request-photo", limit: 40, windowMs: 15 * 60 * 1000 });
  if (!rl.allowed) {
    res.setHeader("Retry-After", String(rl.retryAfterSeconds));
    return res.status(429).json({ error: "Too many uploads. Please try again in a few minutes." });
  }

  try {
    const { draft_id, content_type } = parseBody(req);
    if (!isUuid(draft_id)) return res.status(400).json({ error: "Invalid upload session" });
    const ext = REQUEST_PHOTO_TYPES[content_type];
    if (!ext) return res.status(400).json({ error: "Photos must be JPG, PNG, WEBP or HEIC" });

    const path = requestPhotoPath(draft_id, crypto.randomUUID(), ext);
    const { data, error } = await serviceClient().storage.from(PHOTO_BUCKET).createSignedUploadUrl(path);
    if (error) throw error;
    return res.status(200).json({ path, upload_url: data.signedUrl });
  } catch (err) {
    console.error("BOOKING_REQUEST_PHOTO_FAILED", { error: err?.message || err });
    return res.status(500).json({ error: "Upload failed. Please try again." });
  }
}
