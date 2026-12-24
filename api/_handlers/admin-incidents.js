import verifyAdmin from "../_verifyAdmin.js";
import { serviceClient, parseBody } from "../_staffAuth.js";
import {
  canReview, canSeePhotos, summaryView, reviewView, isUnread, parseFollowUp, signPhotos, isUuid, isNotSetUp, NOT_SET_UP,
} from "../_incidents.js";

/**
 * Incident follow-up (owner / manager). Managers get employees' reports, without the injury
 * details, photos and insurance notes kept for the owner (see _incidents.js).
 * GET → { incidents } open ones first, then the latest 100 closed
 * GET ?id → { incident } with photos and history
 * PATCH { id, version, …follow-up fields, private?, status? } → { incident }
 *   status "closed" (owner) needs the cause, fix and check filled in; "reviewing" reopens.
 */
export default async function handler(req, res) {
  let actor;
  try {
    ({ admin: actor } = await verifyAdmin(req));
  } catch (err) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const sb = serviceClient();
    const { data: staff, error: sErr } = await sb.from("staff").select("id, full_name, role");
    if (sErr) throw sErr;
    const byId = new Map((staff || []).map((s) => [s.id, s]));
    const owner = actor.role === "owner";

    const load = async (id) => {
      if (!isUuid(id)) return null;
      const { data, error } = await sb.from("incident_reports").select("*").eq("id", id).maybeSingle();
      if (error) throw error;
      return data && canReview(actor, byId.get(data.reported_by)) ? data : null;
    };
    const loadPrivate = async (id) => {
      const { data, error } = await sb.from("incident_private").select("*").eq("incident_id", id).maybeSingle();
      if (error) throw error;
      return data;
    };
    const detail = async (row) => {
      const [priv, { data: photos, error: pErr }, { data: updates, error: uErr }, { data: booking, error: bErr }] = await Promise.all([
        owner ? loadPrivate(row.id) : null,
        canSeePhotos(actor, row)
          ? sb.from("incident_photos").select("id, storage_path, created_at").eq("incident_id", row.id).order("created_at")
          : { data: [] },
        sb.from("incident_updates").select("*").eq("incident_id", row.id).order("created_at"),
        row.booking_id
          ? sb.from("bookings").select("id, scheduled_start, customers:customer_id ( full_name ), vehicles:vehicle_id ( vehicle_year, vehicle_make, vehicle_model )").eq("id", row.booking_id).maybeSingle()
          : { data: null },
      ]);
      for (const e of [pErr, uErr, bErr]) if (e) throw e;
      const v = booking?.vehicles;
      return reviewView(row, {
        actor,
        reporter: byId.get(row.reported_by),
        priv,
        photos: await signPhotos(sb, photos),
        updates,
        booking: booking && {
          scheduled_start: booking.scheduled_start,
          customer: booking.customers?.full_name || null,
          vehicle: v ? [v.vehicle_year, v.vehicle_make, v.vehicle_model].filter(Boolean).join(" ") : null,
        },
      });
    };

    if (req.method === "GET") {
      if (req.query?.id) {
        const row = await load(req.query.id);
        if (!row) return res.status(404).json({ error: "Incident not found" });
        const incident = await detail(row);
        if (owner && isUnread(actor, row)) {
          const { error } = await sb.from("incident_reports").update({ owner_read_at: new Date().toISOString() }).eq("id", row.id);
          if (error) throw error;
        }
        return res.status(200).json({ incident });
      }
      const [{ data: open, error: oErr }, { data: closed, error: cErr }] = await Promise.all([
        sb.from("incident_reports").select("*").neq("status", "closed").order("created_at", { ascending: false }),
        sb.from("incident_reports").select("*").eq("status", "closed").order("created_at", { ascending: false }).limit(100),
      ]);
      if (oErr) throw oErr;
      if (cErr) throw cErr;
      return res.status(200).json({
        incidents: [...open, ...closed]
          .filter((r) => canReview(actor, byId.get(r.reported_by)))
          .map((r) => summaryView(r, byId.get(r.reported_by), actor)),
      });
    }

    if (req.method === "PATCH") {
      const body = parseBody(req);
      const row = await load(body.id);
      if (!row) return res.status(404).json({ error: "Incident not found" });
      const stale = "Someone else just updated this incident. Reload it and try again.";
      if (Number(body.version) !== row.version) return res.status(409).json({ error: stale });

      const priv = owner ? await loadPrivate(row.id) : null;
      const { error, update, updatePrivate, changes, privateChanges } = parseFollowUp(body, { actor, incident: row, priv });
      if (error) return res.status(400).json({ error });

      const { data: saved, error: uErr } = await sb
        .from("incident_reports").update(update).eq("id", row.id).eq("version", row.version).select("*").maybeSingle();
      if (uErr) throw uErr;
      if (!saved) return res.status(409).json({ error: stale });

      if (updatePrivate) {
        const { error: pErr } = priv
          ? await sb.from("incident_private").update({ ...updatePrivate, updated_at: update.updated_at }).eq("incident_id", row.id)
          : await sb.from("incident_private").insert({ incident_id: row.id, ...updatePrivate });
        if (pErr) throw pErr;
      }
      const log = (ch, owner_only) => ({
        incident_id: row.id, staff_id: isUuid(actor.id) ? actor.id : null, author_name: actor.name, changes: ch, owner_only,
      });
      const logs = [];
      if (Object.keys(changes).length) logs.push(log(changes, false));
      if (Object.keys(privateChanges).length) logs.push(log(privateChanges, true));
      if (logs.length) {
        const { error: lErr } = await sb.from("incident_updates").insert(logs);
        if (lErr) throw lErr;
      }
      return res.status(200).json({ incident: await detail(saved) });
    }

    return res.status(405).json({ error: "Method not allowed" });
  } catch (err) {
    if (isNotSetUp(err)) return res.status(503).json({ error: NOT_SET_UP });
    console.error("admin-incidents error:", err);
    return res.status(500).json({ error: "Server error" });
  }
}
