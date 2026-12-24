// Equipment register and maintenance log rules (IMP-053, IMP-137). Pure functions, so tests
// cover them without a database.
//
// Whether equipment may be used is never stored: it is worked out from the append-only log.
// New equipment is on hold, a stop-use defect or a hold puts it on hold, and only a 'release'
// entry naming those entries clears them. A repair can't.

import { DateTime } from "luxon";
import { isReceiptPath } from "./_expenses.js";

export const CATEGORIES = ["Power", "Water", "Vacuum & extraction", "Air", "Polishing", "Vehicle & trailer", "Hand tools", "Safety", "Other"];
export const LOG_KINDS = ["service", "defect", "repair", "reading"]; // anyone signed in; also the correctable ones
export const CONTROL_KINDS = ["hold", "release", "close_defect"];

const DUE_SOON_DAYS = 7;
const DUE_SOON_HOURS = 5;
const STALE_READING_DAYS = 30;
// A yearly task finished up to this many days before its deadline counts for that deadline.
const SEASON_WINDOW_DAYS = 180;

const day = (iso) => DateTime.fromISO(iso, { zone: "utc" });
const plusDays = (iso, n) => day(iso).plus({ days: n }).toISODate();
const daysBetween = (from, to) => Math.round(day(to).diff(day(from), "days").days);
const num = (v) => (v == null ? null : Number(v));
const byCreated = (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at);

/** Who may do what. Returns null when allowed, otherwise the reason. */
export function denied(actor, action) {
  if (["release", "verify_schedule"].includes(action)) {
    return actor.role === "owner" ? null : action === "release" ? "Only the owner can return equipment to service" : "Only the owner can turn on a reminder";
  }
  if (["save_equipment", "save_schedule", "remove_schedule", "retire", "hold", "close_defect"].includes(action)) {
    return ["owner", "manager"].includes(actor.role) ? null : "Only managers and the owner can do that";
  }
  return null;
}

/**
 * Collapses corrections: one record per original entry, showing its latest correction, with the
 * earlier versions kept in `history`. What an entry *is* (its id, kind, stop-use flag and linked
 * defect) always comes from the original, so a correction can't quietly lift a hold.
 */
export function effectiveLog(rows) {
  const sorted = [...rows].sort(byCreated);
  const roots = new Map();
  for (const r of sorted) if (!r.corrects_id) roots.set(r.id, { root: r, versions: [r] });
  for (const r of sorted) if (r.corrects_id) roots.get(r.corrects_id)?.versions.push(r);
  return [...roots.values()].map(({ root, versions }) => {
    const latest = versions[versions.length - 1];
    return {
      ...latest,
      id: root.id,
      kind: root.kind,
      stops_use: !!root.stops_use,
      defect_id: root.defect_id || null,
      clears: root.clears || [],
      schedule_ids: latest.schedule_ids || [],
      meter_hours: num(latest.meter_hours),
      created_at: root.created_at,
      staff_id: root.staff_id,
      corrected_at: versions.length > 1 ? latest.created_at : null,
      corrected_by: versions.length > 1 ? latest.staff_id : null,
      history: versions.slice(0, -1),
    };
  });
}

/** Can it be used, and what stands in the way. `log` is effectiveLog() output. */
export function serviceState(equipment, log) {
  const releases = log.filter((e) => e.kind === "release");
  const cleared = new Set(releases.flatMap((e) => e.clears));
  const closed = new Set(log.filter((e) => e.kind === "close_defect").map((e) => e.defect_id));
  const repaired = new Set(log.filter((e) => e.kind === "repair" && e.defect_id).map((e) => e.defect_id));
  const holds = log.filter((e) => (e.kind === "hold" || (e.kind === "defect" && e.stops_use)) && !cleared.has(e.id));
  const defects = log
    .filter((e) => e.kind === "defect" && !cleared.has(e.id) && (e.stops_use || !closed.has(e.id)))
    .map((e) => ({ ...e, repair_logged: repaired.has(e.id) }));
  const status = equipment.retired_at ? "retired" : !releases.length ? "not_released" : holds.length ? "on_hold" : "in_service";
  return { status, usable: status === "in_service", holds, defects };
}

/** Oldest first by the day an entry describes, then by when it was first logged. */
const byDay = (a, b) => (a.entry_date === b.entry_date ? byCreated(a, b) : a.entry_date < b.entry_date ? -1 : 1);

/**
 * Metered entries, oldest first. run_hours is the machine's total: a replaced or reset meter
 * starts again from a low number, so what the old meter had reached (`offset`) is added on.
 */
function readings(log) {
  let offset = 0;
  let previous = null;
  return log.filter((e) => e.meter_hours != null).sort(byDay).map((e) => {
    if (e.meter_replaced && previous != null) offset += previous;
    previous = e.meter_hours;
    return { ...e, offset, run_hours: offset + e.meter_hours };
  });
}

function seasonDate(year, mmdd) {
  const [m, d] = mmdd.split("-").map(Number);
  // Feb 29 falls back to the last day of February.
  return DateTime.utc(year, m, 1).set({ day: Math.min(d, DateTime.utc(year, m, 1).daysInMonth) }).toISODate();
}

/** The next yearly deadline on or after `from`. */
function nextSeason(from, mmdd) {
  const y = Number(from.slice(0, 4));
  return [y, y + 1].map((n) => seasonDate(n, mmdd)).find((d) => d >= from);
}

/**
 * Last service, next due and state of one maintenance task.
 * state: not_active | needs_reading | overdue | due_soon | ok
 */
export function scheduleState(schedule, equipment, log, today) {
  const done = log
    .filter((e) => e.kind === "service" && e.schedule_ids.includes(schedule.id))
    .sort(byDay);
  const last = done[done.length - 1] || null;
  const metered = readings(log);
  const reading = metered[metered.length - 1] || null;

  const everyHours = num(last ? schedule.every_hours : schedule.initial_hours ?? schedule.every_hours);
  const everyDays = num(last ? schedule.every_days : schedule.initial_days ?? schedule.every_days);
  const startOffset = metered.filter((e) => e.entry_date <= schedule.start_on).pop()?.offset ?? 0;
  const fromHours = last
    ? metered.find((e) => e.id === last.id)?.run_hours ?? null
    : schedule.start_hours == null ? null : startOffset + num(schedule.start_hours);
  const fromDate = last ? last.entry_date : schedule.start_on;

  const dueDates = [];
  if (everyDays != null) dueDates.push(plusDays(fromDate, everyDays));
  if (schedule.season_day) dueDates.push(nextSeason(last ? plusDays(fromDate, SEASON_WINDOW_DAYS) : fromDate, schedule.season_day));
  const dueDate = dueDates.sort()[0] || null;
  const dueHours = everyHours != null && fromHours != null ? Math.round((fromHours + everyHours) * 10) / 10 : null;
  const runHours = reading ? Math.round(reading.run_hours * 10) / 10 : null;

  let readingProblem = null;
  if (everyHours != null) {
    if (fromHours == null) readingProblem = last ? "The last service has no hour reading" : "No starting hour reading";
    else if (!reading) readingProblem = "No hour reading yet";
    else if (runHours < fromHours) readingProblem = "The latest reading is lower than at the last service";
    else if (daysBetween(reading.entry_date, today) > STALE_READING_DAYS) readingProblem = `No hour reading in ${STALE_READING_DAYS} days`;
  }

  const overdue = (dueDate && dueDate < today) || (dueHours != null && reading && runHours >= dueHours);
  const soon = (dueDate && daysBetween(today, dueDate) <= DUE_SOON_DAYS) || (dueHours != null && reading && dueHours - runHours <= DUE_SOON_HOURS);
  const state = !schedule.active ? "not_active" : overdue ? "overdue" : readingProblem ? "needs_reading" : soon ? "due_soon" : "ok";

  return {
    state,
    last_done: last ? { entry_id: last.id, date: last.entry_date, hours: last.meter_hours } : null,
    // An interval nobody has checked against the manual shows no due date at all.
    due_date: schedule.active ? dueDate : null,
    // In the numbers the current meter shows.
    due_hours: schedule.active && dueHours != null ? Math.max(0, Math.round((dueHours - (reading?.offset ?? 0)) * 10) / 10) : null,
    reading_problem: schedule.active ? readingProblem : null,
  };
}

/** Everything the screens need about one piece of equipment. */
export function describeEquipment(equipment, rows, schedules, today) {
  const log = effectiveLog(rows);
  const service = serviceState(equipment, log);
  const reading = readings(log).pop() || null;
  const services = log.filter((e) => e.kind === "service").map((e) => e.entry_date).sort();
  return {
    ...equipment,
    status: service.status,
    usable: service.usable,
    holds: service.holds,
    defects: service.defects,
    last_service: services[services.length - 1] || null,
    // A service on metered equipment without its hours needs someone to fill the gap.
    missing_readings: equipment.has_meter ? log.filter((e) => e.kind === "service" && e.meter_hours == null).map((e) => e.id) : [],
    meter: reading ? { hours: reading.meter_hours, date: reading.entry_date } : null,
    schedules: schedules
      .filter((s) => !s.removed_at)
      .map((s) => ({ ...s, ...scheduleState(s, equipment, log, today) })),
    log: log.sort((a, b) => (a.entry_date === b.entry_date ? byCreated(b, a) : a.entry_date < b.entry_date ? 1 : -1)),
  };
}

/** Overdue work, open defects and missing readings, for Today and the manager report (IMP-030). */
export function summarize(items) {
  const live = items.filter((i) => i.status !== "retired");
  const tasks = (state) => live.flatMap((i) => i.schedules.filter((s) => s.state === state).map((s) => ({ equipment_id: i.id, name: i.name, task: s.task })));
  return {
    overdue: tasks("overdue"),
    due_soon: tasks("due_soon"),
    needs_reading: live
      .filter((i) => i.missing_readings.length || i.schedules.some((s) => s.state === "needs_reading"))
      .map((i) => ({ equipment_id: i.id, name: i.name })),
    defects: live.flatMap((i) => i.defects.map((d) => ({ equipment_id: i.id, name: i.name, stops_use: d.stops_use, repair_logged: d.repair_logged, description: d.description }))),
    on_hold: live.filter((i) => i.status === "on_hold").map((i) => ({ equipment_id: i.id, name: i.name })),
    not_released: live.filter((i) => i.status === "not_released").map((i) => ({ equipment_id: i.id, name: i.name })),
  };
}

/* ---------------- input checks: each returns { error } or the values to save ---------------- */

const text = (v, max = 1000) => {
  const s = v == null ? "" : String(v).trim();
  return s ? s.slice(0, max) : null;
};
const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && day(v).isValid;
/** undefined = not a usable number */
const amount = (v, { integer = false, zero = false } = {}) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || (!zero && n === 0) || n >= 1e6 || (integer && !Number.isInteger(n))) return undefined;
  return Math.round(n * 10) / 10;
};

export function parseEquipment(body) {
  const name = text(body.name, 120);
  if (!name) return { error: "Name the equipment" };
  if (!CATEGORIES.includes(body.category)) return { error: "Pick a category" };
  return {
    values: {
      name,
      category: body.category,
      make_model: text(body.make_model, 200),
      serial_number: text(body.serial_number, 120),
      location: text(body.location, 200),
      has_meter: body.has_meter === true,
      manual_ref: text(body.manual_ref, 500),
      use_limits: text(body.use_limits),
      notes: text(body.notes),
    },
  };
}

export function parseSchedule(body, { equipment, today }) {
  const task = text(body.task, 200);
  if (!task) return { error: "Name the maintenance task" };
  const v = {
    task,
    initial_hours: amount(body.initial_hours),
    initial_days: amount(body.initial_days, { integer: true }),
    every_hours: amount(body.every_hours),
    every_days: amount(body.every_days, { integer: true }),
    start_hours: amount(body.start_hours, { zero: true }),
  };
  if (Object.values(v).includes(undefined)) return { error: "Check the hours and days: they must be positive numbers" };
  const season = text(body.season_day, 5);
  if (season && !(/^\d{2}-\d{2}$/.test(season) && isDate(`2028-${season}`))) return { error: "Enter the yearly deadline as month and day" };
  if (v.every_hours == null && v.every_days == null && !season) return { error: "Enter how often it repeats: hours, days or a yearly deadline" };
  if ((v.initial_hours != null && v.every_hours == null) || (v.initial_days != null && v.every_days == null)) {
    return { error: "A first service also needs its repeat interval" };
  }
  if (v.every_hours != null && !equipment.has_meter) return { error: "This equipment has no hour meter. Turn that on first, or use days" };
  const start = body.start_on || today;
  if (!isDate(start)) return { error: "Pick the date the first interval counts from" };
  return { values: { ...v, season_day: season, start_on: start, manual_ref: text(body.manual_ref, 500) } };
}

/**
 * Checks a log entry (service, defect, repair, reading) or a correction to one.
 * `item` is describeEquipment() output; `original` is the entry being corrected.
 */
export function parseLogEntry(body, { item, original = null, today, staff }) {
  const kind = original ? original.kind : body.kind;
  if (!LOG_KINDS.includes(kind)) return { error: "Pick what you're recording" };
  const date = body.entry_date || today;
  if (!isDate(date) || date > today) return { error: "Pick the date (not in the future)" };

  const hours = amount(body.meter_hours, { zero: true });
  if (hours === undefined) return { error: "Check the hour reading" };
  if (hours != null && !item.has_meter) return { error: "This equipment has no hour meter" };
  if (kind === "reading" && hours == null) return { error: "Enter the hours shown on the meter" };

  const entry = {
    equipment_id: item.id,
    kind,
    entry_date: date,
    staff_id: staff.id,
    performed_by: text(body.performed_by, 120),
    meter_hours: hours,
    meter_replaced: hours != null && (body.meter_replaced === true || !!original?.meter_replaced),
    description: text(body.description),
    action_taken: text(body.action_taken),
    parts: text(body.parts),
    notes: text(body.notes),
    receipt_path: null,
    stops_use: false,
    schedule_ids: [],
    defect_id: null,
    corrects_id: null,
    correction_reason: null,
  };
  if (kind === "service" && !entry.action_taken) return { error: "Say what was done" };
  if (kind === "repair" && !entry.action_taken) return { error: "Say what was repaired" };
  if (kind === "defect" && !entry.description) return { error: "Say what's wrong with it" };

  if (kind === "service") {
    const ids = Array.isArray(body.schedule_ids) ? [...new Set(body.schedule_ids)] : [];
    const known = new Set([...item.schedules.map((s) => s.id), ...(original?.schedule_ids || [])]);
    if (ids.some((id) => !known.has(id))) return { error: "That maintenance task isn't on this equipment" };
    entry.schedule_ids = ids;
  }

  if (body.receipt_path) {
    const kept = original && body.receipt_path === original.receipt_path;
    // Files uploaded by someone else can't be attached to your entry.
    if (!kept && !(isReceiptPath(body.receipt_path) && body.receipt_path.startsWith(`receipts/${staff.id}/`))) return { error: "Upload the photo or receipt again" };
    entry.receipt_path = body.receipt_path;
  }

  if (original) {
    entry.corrects_id = original.id;
    entry.correction_reason = text(body.correction_reason, 300);
    if (!entry.correction_reason) return { error: "Say why you're correcting it" };
    entry.stops_use = original.stops_use;
    entry.defect_id = original.defect_id;
  } else {
    // Anything but a clear "still safe to use" stops the equipment.
    if (kind === "defect") entry.stops_use = body.stops_use !== false;
    if (kind === "repair" && body.defect_id) {
      if (!item.defects.some((d) => d.id === body.defect_id)) return { error: "That problem isn't open any more" };
      entry.defect_id = body.defect_id;
    }
  }

  if (hours != null) {
    const others = readings(item.log.filter((e) => e.id !== original?.id));
    // A correction keeps its place among the day's entries; a new entry goes after them.
    const place = { entry_date: date, created_at: original?.created_at || "9999-12-31T00:00:00Z" };
    const before = others.filter((e) => byDay(e, place) <= 0).pop();
    const after = others.find((e) => byDay(e, place) > 0);
    if (!entry.meter_replaced && before && hours < before.meter_hours) return { error: `The meter already read ${before.meter_hours} hours on ${before.entry_date}. Check the number`, meter_conflict: true };
    if (after && !after.meter_replaced && hours > after.meter_hours) return { error: `The meter read only ${after.meter_hours} hours on ${after.entry_date}. Check the number` };
  }
  return { entry };
}
