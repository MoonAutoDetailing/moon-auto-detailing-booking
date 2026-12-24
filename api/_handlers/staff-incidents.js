import crypto from "crypto";
import { requireRole, ROLES, serviceClient, sendAuthError, parseBody } from "../_staffAuth.js";
import {
  INCIDENT_BUCKET, isPhotoType, incidentPhotoPath, parseReport, parseAddition, reporterView, canReview,
  isInjury, isUuid, signPhotos, isNotSetUp, NOT_SET_UP,
} from "../_incidents.js";

/** Runs an insert that may already have happened (a re-sent report); a duplicate is fine. */
async function insertOnce(query) {
  const { error } = await query;
  if (error && error.code !== "23505") throw error;
}

/** Emails the owner and the managers who may read this report. Never fails the report. */
async function alertReviewers(sb, incident, reporter) {
  try {
    const { data: staff, error } = await sb.from("staff").select("id, email, role").eq("active", true).in("role", ["owner", "manager"]);
    if (error) throw error;
    const recipients = (staff || []).filter((s) => s.id !== reporter.id && canReview(s, reporter));
    if (!recipients.length) return false;
    const { sendIncidentAlert } = await import("../_email/sendIncidentAlertEmail.js");
    const sent = await sendIncidentAlert(recipients, { number: incident.number, injury: isInjury(incident) });
    if (sent) await sb.from("incident_reports").update({ alerted_at: new Date().toISOString() }).eq("id", incident.id);
    return sent;
  } catch (err) {
    console.error("staff-incidents alert error:", err);
    return false;
  }
}

/**
 * Incident reports by the signed-in team member. Everyone can file one and see their own.
 * GET → { incidents } your reports (newest first), with your photos and additions
 * POST { action: "sign", content_type } → { path, upload_url } for one photo
 * POST { action: "report", client_key, types, date, time, location, description, … , photos: [path] }
 *      → { number, alerted }; sending the same client_key again never makes a second report
 * POST { action: "add", id, note?, photos? } → adds facts or photos to your open report
 * There is no edit or delete: a report stays as it was first written.
 */
export default async function handler(req, res) {
  const sb = serviceClient();
  let staff;
  try {
    staff = await requireRole(req, ROLES, { sb });
  } catch (err) {
    if (sendAuthError(res, err)) return;
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    if (req.method === "GET") {
      const { data: rows, error } = await sb
        .from("incident_reports").select("*").eq("reported_by", staff.id).order("created_at", { ascending: false }).limit(50);
      if (error) throw error;
      const ids = (rows || []).map((r) => r.id);
      if (!ids.length) return res.status(200).json({ incidents: [] });
      const [{ data: photos, error: pErr }, { data: notes, error: nErr }] = await Promise.all([
        sb.from("incident_photos").select("id, incident_id, storage_path, created_at").in("incident_id", ids).eq("staff_id", staff.id).order("created_at"),
        sb.from("incident_updates").select("incident_id, note, created_at").in("incident_id", ids).eq("staff_id", staff.id).order("created_at"),
      ]);
      if (pErr) throw pErr;
      if (nErr) throw nErr;
      const signed = new Map((await signPhotos(sb, photos)).map((p) => [p.id, p]));
      return res.status(200).json({
        incidents: rows.map((r) => ({
          ...reporterView(r),
          photos: photos.filter((p) => p.incident_id === r.id).map((p) => signed.get(p.id)),
          notes: notes.filter((n) => n.incident_id === r.id && n.note).map(({ note, created_at }) => ({ note, created_at })),
        })),
      });
    }

    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const body = parseBody(req);

    if (body.action === "sign") {
      if (!isPhotoType(body.content_type)) return res.status(400).json({ error: "Only photos can be added" });
      const path = incidentPhotoPath(staff.id, crypto.randomUUID(), body.content_type);
      const { data, error } = await sb.storage.from(INCIDENT_BUCKET).createSignedUploadUrl(path);
      if (error) throw error;
      return res.status(200).json({ path, upload_url: data.signedUrl });
    }

    const CLOSED = "This report is closed. Talk to the owner.";
    const savePhotos = async (incidentId, paths) => {
      for (const storage_path of paths) {
        await insertOnce(sb.from("incident_photos").insert({ incident_id: incidentId, staff_id: staff.id, storage_path }));
      }
    };
    /** Facts or photos added after the report was filed: recorded in its history. */
    const addTo = async (incident, note, photos) => {
      await savePhotos(incident.id, photos);
      const { error: uErr } = await sb.from("incident_updates").insert({
        incident_id: incident.id,
        staff_id: staff.id,
        author_name: staff.full_name,
        note: note || `Added ${photos.length} photo${photos.length === 1 ? "" : "s"}`,
        // What's added to an injury report may be about someone's health.
        owner_only: isInjury(incident),
      });
      if (uErr) throw uErr;
      // Back to unread for the owner: a hospital visit added later can start a reporting deadline.
      if (staff.role !== "owner") {
        const { error: rErr } = await sb.from("incident_reports").update({ owner_read_at: null }).eq("id", incident.id);
        if (rErr) throw rErr;
      }
    };

    if (body.action === "report") {
      const { error, report, injury, photos } = parseReport(body, { staffId: staff.id });
      if (error) return res.status(400).json({ error });
      if (report.booking_id) {
        const { data: job, error: jErr } = await sb.from("bookings").select("id").eq("id", report.booking_id).maybeSingle();
        if (jErr) throw jErr;
        if (!job) return res.status(400).json({ error: "Pick the job again" });
      }

      await insertOnce(sb.from("incident_reports").insert(staff.role === "owner" ? { ...report, owner_read_at: new Date().toISOString() } : report));
      const { data: saved, error: sErr } = await sb
        .from("incident_reports").select("*").eq("client_key", report.client_key).eq("reported_by", staff.id).single();
      if (sErr) throw sErr;
      // If the connection drops in here, sending again fills in whatever is missing.
      if (injury) await insertOnce(sb.from("incident_private").insert({ incident_id: saved.id, ...injury }));
      const { data: have, error: hErr } = await sb.from("incident_photos").select("storage_path").eq("incident_id", saved.id);
      if (hErr) throw hErr;
      const missing = photos.filter((p) => !have.some((h) => h.storage_path === p));
      if (missing.length) {
        if (saved.status === "closed") return res.status(409).json({ error: CLOSED });
        // Someone has already read or worked on it, so late photos count as an addition.
        const handled = staff.role !== "owner" && (saved.status !== "new" || saved.owner_read_at);
        if (handled) await addTo(saved, null, missing);
        else await savePhotos(saved.id, missing);
      }
      const alerted = !!saved.alerted_at || (await alertReviewers(sb, saved, staff));
      return res.status(201).json({ id: saved.id, number: saved.number, alerted });
    }

    if (body.action === "add") {
      if (!isUuid(body.id)) return res.status(400).json({ error: "Missing id" });
      const { data: incident, error: iErr } = await sb
        .from("incident_reports").select("*").eq("id", body.id).eq("reported_by", staff.id).maybeSingle();
      if (iErr) throw iErr;
      if (!incident) return res.status(404).json({ error: "Report not found" });
      if (incident.status === "closed") return res.status(409).json({ error: CLOSED });
      const { error, note, photos } = parseAddition(body, staff.id);
      if (error) return res.status(400).json({ error });
      await addTo(incident, note, photos);
      return res.status(201).json({ ok: true });
    }

    return res.status(400).json({ error: "Unknown action" });
  } catch (err) {
    if (isNotSetUp(err)) return res.status(503).json({ error: NOT_SET_UP });
    console.error("staff-incidents error:", err);
    return res.status(500).json({ error: "Server error" });
  }
}
