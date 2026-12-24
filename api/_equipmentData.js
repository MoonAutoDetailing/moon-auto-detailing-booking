// Loads the equipment register with its maintenance log (server only).
import { describeEquipment } from "./_equipment.js";

const PAGE = 1000;

// The API returns at most 1000 rows per request. A cut-off log could hide a hold, so always
// read to the end.
async function readAll(query) {
  const rows = [];
  for (let after = null; ; ) {
    let q = query();
    if (after) q = q.gt("id", after);
    const { data, error } = await q.order("id").limit(PAGE);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE) return rows;
    after = data[data.length - 1].id;
  }
}

/** All equipment (or just `id`), described: state, defects, due work and log. */
export async function loadEquipment(sb, today, id = null) {
  const table = (name, column) => () => (id ? sb.from(name).select("*").eq(column, id) : sb.from(name).select("*"));
  const [equipment, schedules, log] = await Promise.all([
    readAll(table("equipment", "id")),
    readAll(table("equipment_schedules", "equipment_id")),
    readAll(table("equipment_log", "equipment_id")),
  ]);
  const group = (rows) => {
    const m = new Map();
    for (const r of rows) m.set(r.equipment_id, [...(m.get(r.equipment_id) || []), r]);
    return m;
  };
  const tasks = group(schedules);
  const entries = group(log);
  return equipment
    .map((e) => describeEquipment(e, entries.get(e.id) || [], tasks.get(e.id) || [], today))
    .sort((a, b) => a.name.localeCompare(b.name));
}
