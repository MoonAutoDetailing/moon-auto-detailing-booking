import crypto from "crypto";
import { rateLimit } from "../_rateLimit.js";
import { serviceClient, parseBody } from "../_staffAuth.js";
import { PHOTO_BUCKET } from "../_jobs.js";
import { isUuid, requestPhotoPath, REQUEST_PHOTO_TYPES } from "../_addOns.js";
import { isSeasonClosed } from "../_seasonStatus.js";

// Most a booking needs is 6 (four add-ons x 1, paint correction quote x 2); leave room for extras.
export const MAX_PHOTOS_PER_REQUEST = 20;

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

  const rl = await rateLimit(req, { key: "booking-request-photo", limit: 40, windowMs: 15 * 60 * 1000 });
  if (!rl.allowed) {
    res.setHeader("Retry-After", String(rl.retryAfterSeconds));
    return res.status(429).json({ error: "Too many uploads. Please try again in a few minutes." });
  }

  // Only the public booking page uploads request photos; it is closed for the season.
  if (isSeasonClosed()) return res.status(403).json({ error: "Online booking is closed for the season." });

  try {
    const { draft_id, content_type } = parseBody(req);
    if (!isUuid(draft_id)) return res.status(400).json({ error: "Invalid upload session" });
    const ext = REQUEST_PHOTO_TYPES[content_type];
    if (!ext) return res.status(400).json({ error: "Photos must be JPG, PNG, WEBP or HEIC" });

    const bucket = serviceClient().storage.from(PHOTO_BUCKET);
    const { data: existing, error: listErr } = await bucket.list(`requests/${draft_id}`, { limit: MAX_PHOTOS_PER_REQUEST + 1 });
    if (listErr) throw listErr;
    if ((existing || []).length >= MAX_PHOTOS_PER_REQUEST) {
      return res.status(400).json({ error: `You can add up to ${MAX_PHOTOS_PER_REQUEST} photos to one booking request.` });
    }

    const path = requestPhotoPath(draft_id, crypto.randomUUID(), ext);
    const { data, error } = await bucket.createSignedUploadUrl(path);
    if (error) throw error;
    return res.status(200).json({ path, upload_url: data.signedUrl });
  } catch (err) {
    console.error("BOOKING_REQUEST_PHOTO_FAILED", { error: err?.message || err });
    return res.status(500).json({ error: "Upload failed. Please try again." });
  }
}
