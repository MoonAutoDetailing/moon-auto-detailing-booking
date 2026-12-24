import { requireRole, ROLES, serviceClient, sendAuthError, parseBody } from "../_staffAuth.js";
import { todayNY } from "../_subscriptions/lifecycle.js";
import { PHOTO_BUCKET } from "../_jobs.js";
import { CATEGORIES, LOG_KINDS, denied, parseEquipment, parseLogEntry, parseSchedule, summarize } from "../_equipment.js";
import { loadEquipment } from "../_equipmentData.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A refusal the person should read. */
class Refused extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/**
 * Equipment register and maintenance log, for the crew app and the admin.
 * GET            → { items, summary, categories, today, role }
 * GET ?id=       → { item } with its full log
 * POST { action, id, ... } → { item }
 *   anyone signed in: log (service | defect | repair | reading), correct (own entries)
 *   manager + owner:  save_equipment, retire, restore, save_schedule, remove_schedule, hold,
 *                     close_defect (problems that never stopped use), correct (anyone's)
 *   owner only:       release (return to service), verify_schedule (turn a reminder on),
 *                     changing or removing a reminder that is on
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

  const today = todayNY();
  const leader = staff.role !== "employee";
  const load = async (id) => {
    if (!UUID.test(String(id || ""))) throw new Refused(404, "Equipment not found");
    const [item] = await loadEquipment(sb, today, id);
    if (!item) throw new Refused(404, "Equipment not found");
    return item;
  };
  const write = async (query) => {
    const { data, error } = await query;
    if (error) throw error;
    return data;
  };
  // Serial numbers are for managers and the owner.
  const visible = ({ serial_number, ...item }) => (leader ? { ...item, serial_number } : item);

  const detail = async (id) => {
    const item = await load(id);
    const people = new Map((await write(sb.from("staff").select("id, full_name"))).map((s) => [s.id, s.full_name]));
    const paths = [...new Set(item.log.flatMap((e) => [e, ...e.history]).map((e) => e.receipt_path).filter(Boolean))];
    let urls = new Map();
    if (paths.length) {
      const signed = await write(sb.storage.from(PHOTO_BUCKET).createSignedUrls(paths, 3600));
      urls = new Map((signed || []).map((s) => [s.path, s.signedUrl]));
    }
    const named = (e) => ({
      ...e,
      staff_name: people.get(e.staff_id) || "Unknown",
      corrected_by_name: e.corrected_by ? people.get(e.corrected_by) || "Unknown" : null,
      receipt_url: urls.get(e.receipt_path) || null,
    });
    return visible({
      ...item,
      schedules: item.schedules.map((s) => ({ ...s, verified_by_name: people.get(s.verified_by) || null })),
      log: item.log.map((e) => ({ ...named(e), can_correct: LOG_KINDS.includes(e.kind) && (leader || e.staff_id === staff.id), history: e.history.map(named) })),
    });
  };

  const act = async (body) => {
    const { action } = body;
    const why = denied(staff, action === "restore" ? "retire" : action);
    if (why) throw new Refused(403, why);
    const check = (r) => {
      if (r.error) throw new Refused(r.meter_conflict ? 409 : 400, r.error, r.meter_conflict ? { meter_conflict: true } : {});
      return r;
    };
    const note = (v, message) => {
      const s = String(v || "").trim().slice(0, 1000);
      if (!s) throw new Refused(400, message);
      return s;
    };
    const now = new Date().toISOString();

    if (action === "save_equipment" && !body.id) {
      const { values } = check(parseEquipment(body));
      // No log yet, so it starts on hold until the owner releases it.
      const row = await write(sb.from("equipment").insert({ ...values, created_by: staff.id }).select("id").single());
      return row.id;
    }

    const item = await load(body.id);
    const control = (kind, fields) =>
      write(sb.from("equipment_log").insert({ equipment_id: item.id, kind, entry_date: today, staff_id: staff.id, ...fields }));

    if (action === "save_equipment") {
      const { values } = check(parseEquipment(body));
      if (!values.has_meter && item.has_meter && item.schedules.some((s) => s.every_hours != null)) throw new Refused(409, "It has maintenance due by hours. Remove that first");
      await write(sb.from("equipment").update({ ...values, updated_at: now }).eq("id", item.id));
      return item.id;
    }
    if (action === "restore") {
      if (item.status !== "retired") throw new Refused(409, "It isn't retired");
      await write(sb.from("equipment").update({ retired_at: null, retired_reason: null, updated_at: now }).eq("id", item.id));
      return item.id;
    }
    if (item.status === "retired") throw new Refused(409, "This equipment is retired");

    if (action === "retire") {
      const reason = note(body.note, "Say why it's being retired");
      // The hold comes first, so bringing it back later still needs the owner's release.
      await control("hold", { description: `Retired: ${reason}` });
      await write(sb.from("equipment").update({ retired_at: now, retired_reason: reason, updated_at: now }).eq("id", item.id));
      return item.id;
    }

    if (action === "log" || action === "correct") {
      let original = null;
      if (action === "correct") {
        original = item.log.find((e) => e.id === body.entry_id);
        if (!original) throw new Refused(404, "Entry not found");
        if (!LOG_KINDS.includes(original.kind)) throw new Refused(409, "Holds and approvals can't be corrected. Add a new one instead");
        if (!leader && original.staff_id !== staff.id) throw new Refused(403, "You can only correct your own entries");
      }
      if (body.meter_replaced === true && !leader) throw new Refused(403, "Ask a manager to record a replaced meter");
      const { entry } = check(parseLogEntry(body, { item, original, today, staff }));
      await write(sb.from("equipment_log").insert(entry));
      return item.id;
    }

    if (action === "hold") {
      await control("hold", { description: note(body.note, "Say why it's being taken out of service") });
      return item.id;
    }
    if (action === "close_defect") {
      const defect = item.defects.find((d) => d.id === body.defect_id);
      if (!defect) throw new Refused(409, "That problem isn't open any more");
      if (defect.stops_use) throw new Refused(409, "This problem stopped the equipment. The owner closes it by returning the equipment to service");
      await control("close_defect", { defect_id: defect.id, description: note(body.note, "Say what was checked") });
      return item.id;
    }
    if (action === "release") {
      if (item.usable) throw new Refused(409, "It's already in service");
      const description = note(body.note, "Say what was inspected or tested");
      const current = item.holds.map((h) => h.id);
      const seen = new Set(Array.isArray(body.seen_holds) ? body.seen_holds : []);
      if (current.some((h) => !seen.has(h))) throw new Refused(409, "Something new was reported. Read it before returning this to service");
      // Names exactly what was reviewed: a problem reported a moment later still holds it.
      await control("release", { description, clears: current });
      return item.id;
    }

    if (action === "save_schedule") {
      const { values } = check(parseSchedule(body, { equipment: item, today }));
      if (!body.schedule_id) {
        await write(sb.from("equipment_schedules").insert({ ...values, equipment_id: item.id, active: false, created_by: staff.id }));
        return item.id;
      }
      const existing = item.schedules.find((s) => s.id === body.schedule_id);
      if (!existing) throw new Refused(404, "Maintenance task not found");
      if (existing.active && staff.role !== "owner") throw new Refused(403, "Only the owner can change a reminder that's on");
      // Changed intervals have to be checked against the manual again.
      await write(sb.from("equipment_schedules").update({ ...values, active: false, verified_by: null, verified_at: null, updated_at: now }).eq("id", existing.id));
      return item.id;
    }
    if (action === "verify_schedule" || action === "remove_schedule") {
      const existing = item.schedules.find((s) => s.id === body.schedule_id);
      if (!existing) throw new Refused(404, "Maintenance task not found");
      if (action === "remove_schedule") {
        if (existing.active && staff.role !== "owner") throw new Refused(403, "Only the owner can remove a reminder that's on");
        await write(sb.from("equipment_schedules").update({ active: false, removed_at: now, updated_at: now }).eq("id", existing.id));
        return item.id;
      }
      if (body.confirmed !== true) throw new Refused(400, "Confirm that you checked the manual for this exact model");
      const changed = new Refused(409, "This interval was just changed. Reload and check it again");
      if (!body.seen_updated_at) throw changed;
      const manual_ref = note(body.manual_ref, "Enter the manual and page you checked").slice(0, 500);
      // Matches on updated_at so an interval changed meanwhile isn't switched on unseen.
      const rows = await write(
        sb.from("equipment_schedules")
          .update({ active: true, manual_ref, verified_by: staff.id, verified_at: now, updated_at: now })
          .eq("id", existing.id)
          .eq("updated_at", body.seen_updated_at)
          .select("id")
      );
      if (!rows?.length) throw changed;
      return item.id;
    }
    throw new Refused(400, "Unknown action");
  };

  try {
    if (req.method === "GET") {
      if (req.query?.id) return res.status(200).json({ item: await detail(req.query.id) });
      const items = await loadEquipment(sb, today);
      return res.status(200).json({
        today,
        role: staff.role,
        categories: CATEGORIES,
        summary: summarize(items),
        items: items.map(({ log, ...i }) => visible(i)),
      });
    }
    if (req.method === "POST") {
      const id = await act(parseBody(req));
      return res.status(200).json({ item: await detail(id) });
    }
    return res.status(405).json({ error: "Method not allowed" });
  } catch (err) {
    if (err instanceof Refused) return res.status(err.status).json({ error: err.message, ...err.extra });
    console.error("staff-equipment error:", err);
    return res.status(500).json({ error: "Server error" });
  }
}
