// Incident and safety report rules: what a report must contain, who may read what, what a
// reviewer may change, and what has to be filled in before one is closed.
//
// Who sees what:
//   owner     every report, all of it;
//   manager   employees' reports (same hierarchy as time and expenses). When someone was hurt,
//             the injury details, photos and anything the reporter adds later stay with the owner;
//   reporter  their own reports, as they wrote them, plus the status.

import { DateTime } from "luxon";
import { canManageWorkOf } from "./_staffAuth.js";

const BUSINESS_TZ = "America/New_York";
export const INCIDENT_BUCKET = "incident-media";
export const PHOTO_LINK_SECONDS = 600;
export const MAX_PHOTOS = 10;

export const TYPES = {
  injury: "Injury or exposure",
  near_miss: "Near miss or unsafe condition",
  property_damage: "Vehicle or property damage",
  tool_damage: "Tool or equipment damage",
};
export const MEDICAL_CARE = ["none", "first_aid", "doctor", "hospital", "unknown"];
export const SEVERITIES = ["S1", "S2", "S3", "S4"];

/** Follow-up fields a manager or the owner fills in. */
export const REVIEW_TEXT = ["instructions_used", "root_cause", "restriction", "corrective_actions", "responsible", "return_criteria", "closure_evidence"];
export const FIELD_LABELS = {
  status: "Status",
  severity: "Severity",
  instructions_used: "Instructions in use",
  root_cause: "Cause",
  restriction: "What stays stopped",
  corrective_actions: "Corrective actions",
  responsible: "Who is responsible",
  follow_up_on: "Follow-up date",
  return_criteria: "Needed before work resumes",
  closure_evidence: "How the fix was checked",
  carrier_notified_on: "Insurer notified",
  osha_status: "OSHA report",
  osha_reported_on: "OSHA report date",
  claim_notes: "Insurance and claim notes",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (v) => typeof v === "string" && UUID.test(v);
const text = (v, max = 4000) => {
  const s = v == null ? "" : String(v).trim();
  return s ? s.slice(0, max) : null;
};
const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && DateTime.fromISO(v).isValid;

/* ---------------- photos ---------------- */

const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic" };
export const isPhotoType = (t) => Object.prototype.hasOwnProperty.call(EXT, t);
export const incidentPhotoPath = (staffId, id, contentType) => `incidents/${staffId}/${id}.${EXT[contentType]}`;
/** Only paths minted for this person are accepted. */
export function isPhotoPathOf(path, staffId) {
  const [root, owner, file, ...rest] = String(path || "").split("/");
  return root === "incidents" && owner === staffId && !rest.length && /^[0-9a-f-]{36}\.(jpg|png|webp|heic)$/.test(file || "");
}
function parsePhotos(list, staffId) {
  const photos = [...new Set(Array.isArray(list) ? list : [])];
  if (photos.length > MAX_PHOTOS) return { error: `Add up to ${MAX_PHOTOS} photos at a time` };
  if (!photos.every((p) => isPhotoPathOf(p, staffId))) return { error: "Add the photos again" };
  return { photos };
}

/* ---------------- the report ---------------- */

/** Validates a new report. Returns { error } or { report, injury, photos } ready to insert. */
export function parseReport(body, { staffId, now = Date.now() }) {
  if (!isUuid(body.client_key)) return { error: "Reload the page and try again" };
  const types = Object.keys(TYPES).filter((t) => Array.isArray(body.types) && body.types.includes(t));
  if (!types.length) return { error: "Choose what kind of incident it was" };

  const when = isDate(body.date) && /^\d{2}:\d{2}$/.test(body.time || "")
    ? DateTime.fromISO(`${body.date}T${body.time}`, { zone: BUSINESS_TZ })
    : null;
  if (!when?.isValid) return { error: "Enter the date and time it happened" };
  if (when.toMillis() > now + 5 * 60000) return { error: "The time it happened can't be in the future" };

  const location = text(body.location, 300);
  const description = text(body.description);
  if (!location) return { error: "Enter where it happened" };
  if (!description) return { error: "Describe what happened" };
  if (body.booking_id && !isUuid(body.booking_id)) return { error: "Pick the job again" };
  const { error, photos } = parsePhotos(body.photos, staffId);
  if (error) return { error };

  return {
    report: {
      client_key: body.client_key,
      reported_by: staffId,
      booking_id: body.booking_id || null,
      types,
      occurred_at: when.toUTC().toISO(),
      location,
      task: text(body.task, 500),
      equipment: text(body.equipment, 500),
      description,
      people: text(body.people, 1000),
      immediate_actions: text(body.immediate_actions),
      told: text(body.told, 500),
      emergency_called: body.emergency_called === true,
      out_of_use: ["yes", "no"].includes(body.out_of_use) ? body.out_of_use : "na",
    },
    injury: types.includes("injury")
      ? {
          injured_person: text(body.injured_person, 200),
          injury_details: text(body.injury_details),
          medical_care: MEDICAL_CARE.includes(body.medical_care) ? body.medical_care : "unknown",
        }
      : null,
    photos,
  };
}

/** More facts or photos from the reporter. Returns { error } or { note, photos }. */
export function parseAddition(body, staffId) {
  const note = text(body.note);
  const { error, photos } = parsePhotos(body.photos, staffId);
  if (error) return { error };
  if (!note && !photos.length) return { error: "Write what you want to add, or add a photo" };
  return { note, photos };
}

/* ---------------- who sees what ---------------- */

export const isInjury = (incident) => (incident.types || []).includes("injury");
export const canReview = (actor, reporter) => canManageWorkOf(actor, reporter);
/** Still to be read: the owner's own reading counts, not a manager having started on it. */
export const isUnread = (actor, incident) => (actor.role === "owner" ? !incident.owner_read_at : incident.status === "new");
/** Photos of an injury report are for the owner (and whoever took them). */
export const canSeePhotos = (actor, incident) => actor.role === "owner" || !isInjury(incident);

const REPORT_FIELDS = ["id", "number", "types", "occurred_at", "location", "task", "equipment", "description", "people",
  "immediate_actions", "told", "emergency_called", "out_of_use", "status", "created_at"];
const REVIEW_FIELDS = ["severity", ...REVIEW_TEXT, "follow_up_on", "closed_at", "version", "alerted_at"];
const pick = (row, keys) => Object.fromEntries(keys.map((k) => [k, row[k] ?? null]));

export const summaryView = (row, reporter, actor) => ({
  unread: isUnread(actor, row),
  ...pick(row, ["id", "number", "types", "occurred_at", "location", "status", "severity", "follow_up_on", "created_at"]),
  reported_by: reporter?.full_name || "Unknown",
});

/** What the reporter gets back: their own words and the status, never the follow-up. */
export const reporterView = (row) => pick(row, REPORT_FIELDS);

/** One report for the admin. `priv` and `updates` are filtered here, so callers can't leak them. */
export function reviewView(row, { actor, reporter, priv, photos, updates, booking }) {
  const owner = actor.role === "owner";
  return {
    ...pick(row, [...REPORT_FIELDS, ...REVIEW_FIELDS]),
    reported_by: reporter?.full_name || "Unknown",
    booking: booking || null,
    private: owner ? priv || {} : null,
    photos,
    owner_has_more: !owner && isInjury(row),
    updates: (updates || [])
      .filter((u) => owner || !u.owner_only)
      .map((u) => ({
        author: u.author_name,
        note: u.note,
        changed: Object.keys(u.changes || {}).map((k) => FIELD_LABELS[k] || k),
        owner_only: u.owner_only,
        created_at: u.created_at,
      })),
  };
}

/* ---------------- follow-up ---------------- */

/**
 * Validates a follow-up save. Only fields present in the body change.
 * Returns { error } or { update, updatePrivate, changes, privateChanges }.
 */
export function parseFollowUp(body, { actor, incident, priv = null, now = new Date() }) {
  const owner = actor.role === "owner";
  if (incident.status === "closed" && !(owner && body.status === "reviewing")) return { error: "This incident is closed" };

  const next = {};
  for (const k of REVIEW_TEXT) if (body[k] !== undefined) next[k] = text(body[k]);
  if (body.severity !== undefined) {
    if (body.severity && !SEVERITIES.includes(body.severity)) return { error: "Pick a severity" };
    next.severity = body.severity || null;
  }
  if (body.follow_up_on !== undefined) {
    if (body.follow_up_on && !isDate(body.follow_up_on)) return { error: "Pick a follow-up date" };
    next.follow_up_on = body.follow_up_on || null;
  }

  const nextPrivate = {};
  if (body.private) {
    if (!owner) return { error: "Only the owner keeps insurance and official reports" };
    const p = body.private;
    for (const k of ["carrier_notified_on", "osha_reported_on"]) {
      if (p[k] === undefined) continue;
      if (p[k] && !isDate(p[k])) return { error: "Check the dates" };
      nextPrivate[k] = p[k] || null;
    }
    if (p.osha_status !== undefined) {
      if (p.osha_status && !["not_required", "reported"].includes(p.osha_status)) return { error: "Check the OSHA report choice" };
      nextPrivate.osha_status = p.osha_status || null;
    }
    if (p.claim_notes !== undefined) nextPrivate.claim_notes = text(p.claim_notes);
  }

  next.status = "reviewing";
  if (body.status === "closed") {
    if (!owner) return { error: "Only the owner can close an incident" };
    const merged = { ...incident, ...next };
    const missing = ["severity", "root_cause", "corrective_actions", "closure_evidence"].filter((k) => !merged[k]);
    if (isInjury(incident) && !({ ...priv, ...nextPrivate }).osha_status) missing.push("osha_status");
    if (missing.length) return { error: `Fill in before closing: ${missing.map((k) => FIELD_LABELS[k]).join(", ")}` };
    next.status = "closed";
  }

  const diff = (before, after) => Object.fromEntries(
    Object.entries(after).filter(([k, v]) => (before?.[k] ?? null) !== v).map(([k, v]) => [k, { from: before?.[k] ?? null, to: v }]));
  const changes = diff(incident, next);
  const closed = next.status === "closed";
  return {
    update: {
      ...next,
      closed_at: closed ? now.toISOString() : null,
      closed_by: closed && isUuid(actor.id) ? actor.id : null,
      version: incident.version + 1,
      updated_at: now.toISOString(),
    },
    updatePrivate: Object.keys(nextPrivate).length ? nextPrivate : null,
    changes,
    // Which private fields changed, not their contents: those stay in incident_private.
    privateChanges: Object.fromEntries(Object.keys(diff(priv, nextPrivate)).map((k) => [k, true])),
  };
}

/* ---------------- database helpers ---------------- */

/** True when the incident tables aren't in this database yet (migration not applied). */
export const isNotSetUp = (err) => ["42P01", "PGRST205"].includes(err?.code);
export const NOT_SET_UP = "Incident reporting isn't switched on yet. Call the owner or a manager now.";

export async function signPhotos(sb, rows) {
  if (!rows?.length) return [];
  const { data, error } = await sb.storage.from(INCIDENT_BUCKET).createSignedUrls(rows.map((r) => r.storage_path), PHOTO_LINK_SECONDS);
  if (error) throw error;
  const urls = new Map((data || []).map((s) => [s.path, s.signedUrl]));
  return rows.map((r) => ({ id: r.id, url: urls.get(r.storage_path) || null, created_at: r.created_at }));
}
