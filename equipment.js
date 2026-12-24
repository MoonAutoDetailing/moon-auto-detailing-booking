// Equipment register and maintenance log screen, shared by the admin (Weekly → Equipment) and
// the crew app (Jobs → Equipment). All rules are enforced by /api/staff-equipment; this only
// hides buttons a person can't use.

import { icon } from "/ui-icons.js";

const API = "/api/staff-equipment";
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dateText = (d) => new Date(d + "T12:00:00").toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
const stampText = (iso) => new Date(iso).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
const hoursText = (h) => `${Number(h)} h`;

const STATUS = {
  in_service: ["ok", "In service"],
  on_hold: ["bad", "Do not use"],
  not_released: ["bad", "Do not use: not released yet"],
  retired: ["", "Retired"],
};
const TASK_STATE = {
  overdue: ["bad", "Overdue"],
  due_soon: ["warn", "Due soon"],
  needs_reading: ["warn", "Hour reading needed"],
  ok: ["ok", "Up to date"],
  not_active: ["", "Reminder off: manual not checked"],
};
const KIND = { service: "Service", defect: "Problem", repair: "Repair", reading: "Hour reading", hold: "Taken out of service", release: "Returned to service", close_defect: "Problem closed" };

const STYLE = `
.eq { display: grid; gap: 12px; max-width: 860px; margin: 0 auto; width: 100%; font-size: 14px; line-height: 1.45; }
.eq * { box-sizing: border-box; }
.eq h2 { margin: 0; font-size: 20px; }
.eq h3 { margin: 0 0 8px; font-size: 16px; }
.eq p { margin: 0; }
.eq small, .eq .eq-muted { color: rgba(243,246,250,0.65); font-size: 13px; }
.eq-card { border: 1px solid rgba(255,255,255,0.14); border-radius: 14px; padding: 14px; background: #151a21; min-width: 0; overflow-wrap: anywhere; }
.eq-card.bad { border-color: rgba(255,123,123,0.6); background: #2a1719; }
.eq-row { display: flex; align-items: center; gap: 10px; width: 100%; padding: 12px 0; border: 0; border-top: 1px solid rgba(255,255,255,0.08); background: none; color: inherit; font: inherit; text-align: left; }
.eq-row:first-of-type { border-top: 0; }
button.eq-row { cursor: pointer; }
.eq-row .grow { flex: 1; min-width: 0; }
.eq-row strong, .eq-row small { display: block; }
.eq-chip { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 700; background: rgba(255,255,255,0.1); }
.eq-chip.ok { background: rgba(111,211,154,0.18); color: #6fd39a; }
.eq-chip.warn { background: rgba(255,198,92,0.18); color: #ffc65c; }
.eq-chip.bad { background: rgba(255,123,123,0.2); color: #ff9a9a; }
.eq-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.eq-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 44px; padding: 9px 14px; border-radius: 11px; border: 1px solid rgba(255,255,255,0.2); background: #1b222b; color: #f3f6fa; font: inherit; font-weight: 600; cursor: pointer; }
.eq-btn.primary { background: #7fb8e6; border-color: #7fb8e6; color: #07111d; }
.eq-btn.danger { border-color: rgba(255,123,123,0.6); color: #ff9a9a; }
.eq-btn:disabled { opacity: 0.5; cursor: default; }
.eq-form { display: grid; gap: 10px; }
.eq-form label { display: grid; gap: 4px; font-size: 13px; color: rgba(243,246,250,0.75); }
.eq-form label.eq-check { display: flex; gap: 10px; align-items: flex-start; font-size: 14px; color: #f3f6fa; }
.eq-form input:not([type=checkbox]):not([type=radio]), .eq-form select, .eq-form textarea { width: 100%; margin: 0; padding: 11px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.25); background: #0d0f12; color: #fff; font: inherit; font-size: 16px; }
.eq-form textarea { min-height: 74px; resize: vertical; }
.eq-form input[type=checkbox], .eq-form input[type=radio] { width: 20px; height: 20px; margin: 0; flex: none; accent-color: #7fb8e6; }
.eq-form fieldset { border: 0; padding: 0; margin: 0; display: grid; gap: 8px; }
.eq-form legend { padding: 0; margin-bottom: 6px; font-size: 13px; color: rgba(243,246,250,0.75); }
.eq-two { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; align-items: end; }
.eq-error { color: #ff9a9a; font-weight: 600; }
.eq-entry { padding: 12px 0; border-top: 1px solid rgba(255,255,255,0.08); }
.eq-entry:first-of-type { border-top: 0; }
.eq-old { margin-top: 8px; padding-left: 10px; border-left: 2px solid rgba(255,255,255,0.2); }
.eq a { color: #7fb8e6; }
.eq summary { cursor: pointer; color: #7fb8e6; }
`;

function injectStyle() {
  if (document.getElementById("eq-style")) return;
  const s = document.createElement("style");
  s.id = "eq-style";
  s.textContent = STYLE;
  document.head.appendChild(s);
}

const chip = ([tone, label]) => `<span class="eq-chip ${tone}">${esc(label)}</span>`;

async function call(request, url, body) {
  const res = await request(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "Something went wrong"), { data });
  return data;
}

/** Shrinks phone photos before upload; PDFs and photos the browser can't read go as they are. */
async function shrink(file) {
  if (!file.type.startsWith("image/")) return { blob: file, type: file.type };
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.8));
    if (blob) return { blob, type: "image/jpeg" };
  } catch {}
  return { blob: file, type: file.type };
}

async function upload(request, file) {
  const { blob, type } = await shrink(file);
  const { path, upload_url } = await call(request, "/api/receipt-upload-url", { content_type: type });
  const res = await fetch(upload_url, { method: "PUT", headers: { "Content-Type": type, "x-upsert": "false" }, body: blob });
  if (!res.ok) throw new Error("The photo or receipt didn't upload. Try again");
  return path;
}

/** Crew Jobs screen: names what must not be used today. */
export async function equipmentNotice(el, { request }) {
  injectStyle();
  try {
    const { items } = await call(request, API);
    const blocked = items.filter((i) => ["on_hold", "not_released"].includes(i.status));
    if (!blocked.length) return;
    el.innerHTML = `<div class="eq" style="margin-bottom:12px;"><div class="eq-card bad"><strong>Do not use</strong><p>${blocked.map((i) => esc(i.name)).join(", ")}</p></div></div>`;
  } catch (err) {
    el.innerHTML = `<div class="eq" style="margin-bottom:12px;"><p class="eq-muted">Couldn't check equipment status: ${esc(err.message)}</p></div>`;
  }
}

/**
 * @param request  fetch-like function that adds the session header
 * @param notify   (message, isError) shows a banner or toast
 * @param onBack   optional: leaves the screen (crew app)
 */
export function renderEquipment(container, { request, notify, onBack }) {
  injectStyle();
  container.innerHTML = "";
  const root = document.createElement("div");
  root.className = "eq";
  container.appendChild(root);
  let list = null;

  const on = (selector, fn) => root.querySelectorAll(selector).forEach((el) => (el.onclick = () => fn(el)));
  const failed = (err, retry) => {
    root.innerHTML = `<div class="eq-card"><p class="eq-error">${esc(err.message)}</p><div class="eq-actions"><button type="button" class="eq-btn" data-retry>Try again</button></div></div>`;
    on("[data-retry]", retry);
  };

  /* ---------------- list ---------------- */

  async function showList() {
    root.innerHTML = `<p class="eq-muted">Loading…</p>`;
    try { list = await call(request, API); } catch (err) { failed(err, showList); return; }
    const leader = list.role !== "employee";
    const live = list.items.filter((i) => i.status !== "retired");
    const retired = list.items.filter((i) => i.status === "retired");
    const s = list.summary;
    const facts = [
      ["overdue", "Overdue maintenance", s.overdue.map((x) => `${x.name}: ${x.task}`)],
      ["due", "Due soon", s.due_soon.map((x) => `${x.name}: ${x.task}`)],
      ["reading", "Hour readings missing", s.needs_reading.map((x) => x.name)],
      ["defects", "Open problems", s.defects.map((x) => `${x.name}: ${x.description}${x.repair_logged ? " (repair logged, not approved)" : ""}`)],
    ].filter(([, , rows]) => rows.length);
    const rowFor = (i) => {
      const states = i.schedules.map((x) => x.state);
      const task = ["overdue", "needs_reading", "due_soon"].find((x) => states.includes(x));
      return `<button type="button" class="eq-row" data-open="${esc(i.id)}"><span class="grow"><strong>${esc(i.name)}</strong><small>${esc([i.make_model, i.location].filter(Boolean).join(" · ") || i.category)}</small>
        ${chip(STATUS[i.status])} ${task ? chip(TASK_STATE[task]) : ""}</span>${icon("chevronRight", 18)}</button>`;
    };
    root.innerHTML = `
      ${onBack ? `<div><button type="button" class="eq-btn" data-back>${icon("chevronLeft", 16)} Jobs</button></div>` : ""}
      ${facts.length ? `<section class="eq-card"><h3>Needs attention</h3>${facts.map(([, title, rows]) => `<p><strong>${esc(title)}:</strong> ${rows.map(esc).join("; ")}</p>`).join("")}</section>` : ""}
      <section class="eq-card"><h3>Equipment</h3>
        ${live.length ? live.map(rowFor).join("") : `<p class="eq-muted">${leader ? "Nothing in the register yet. Add the first piece of equipment." : "Nothing in the register yet. A manager adds equipment here."}</p>`}
        ${leader ? `<div class="eq-actions"><button type="button" class="eq-btn primary" data-add>${icon("plus", 16)} Add equipment</button></div>` : ""}
      </section>
      ${retired.length ? `<details class="eq-card"><summary>Retired (${retired.length})</summary>${retired.map(rowFor).join("")}</details>` : ""}`;
    on("[data-back]", () => onBack());
    on("[data-open]", (el) => openItem(el.dataset.open));
    on("[data-add]", () => equipmentForm(null));
  }

  async function openItem(id) {
    root.innerHTML = `<p class="eq-muted">Loading…</p>`;
    try { showItem((await call(request, `${API}?id=${encodeURIComponent(id)}`)).item); } catch (err) { failed(err, () => openItem(id)); }
  }

  /* ---------------- one piece of equipment ---------------- */

  function taskHtml(item, t, leader, owner) {
    const repeats = [t.every_hours != null && `every ${hoursText(t.every_hours)}`, t.every_days != null && `every ${t.every_days} days`, t.season_day && `every year by ${dateText(`2028-${t.season_day}`).replace(/, \d+$/, "")}`].filter(Boolean).join(" or ");
    const first = [t.initial_hours != null && hoursText(t.initial_hours), t.initial_days != null && `${t.initial_days} days`].filter(Boolean).join(" or ");
    const due = [t.due_date && dateText(t.due_date), t.due_hours != null && `at ${hoursText(t.due_hours)}`].filter(Boolean).join(" or ");
    const last = t.last_done ? dateText(t.last_done.date) + (t.last_done.hours != null ? ` at ${hoursText(t.last_done.hours)}` : "") : "never logged";
    return `<div class="eq-entry"><strong>${esc(t.task)}</strong> ${chip(TASK_STATE[t.state])}
      <p class="eq-muted">${first ? `First service after ${esc(first)}, then ${esc(repeats)}` : esc(repeats)}</p>
      <p>Last done: ${esc(last)}${due ? ` · Next due: ${esc(due)}` : ""}</p>
      ${t.reading_problem ? `<p class="eq-muted">${esc(t.reading_problem)}</p>` : ""}
      ${t.verified_at ? `<p class="eq-muted">Checked against ${esc(t.manual_ref)} by ${esc(t.verified_by_name || "the owner")}, ${esc(stampText(t.verified_at))}</p>` : ""}
      ${item.status !== "retired" && leader && (owner || !t.active) ? `<div class="eq-actions">
        ${owner && !t.active ? `<button type="button" class="eq-btn primary" data-verify="${esc(t.id)}">Turn on reminder</button>` : ""}
        <button type="button" class="eq-btn" data-task="${esc(t.id)}">Edit</button>
        <button type="button" class="eq-btn" data-untask="${esc(t.id)}">Remove</button></div>` : ""}</div>`;
  }

  function entryBody(item, e) {
    const tasks = (e.schedule_ids || []).map((id) => item.schedules.find((s) => s.id === id)?.task).filter(Boolean);
    const line = (label, v) => (v ? `<p>${label ? `<span class="eq-muted">${label}:</span> ` : ""}${esc(v)}</p>` : "");
    return `${line("", e.description)}${line("Done", e.action_taken)}${line("Tasks", tasks.join(", "))}${line("Hours", e.meter_hours != null ? hoursText(e.meter_hours) : e.kind === "service" && item.has_meter ? "missing" : "")}
      ${line("Parts", e.parts)}${line("Notes", e.notes)}${line("Work by", e.performed_by)}
      ${e.receipt_url ? `<p><a href="${esc(e.receipt_url)}" target="_blank" rel="noopener">Photo or receipt</a></p>` : ""}`;
  }

  function entryHtml(item, e) {
    return `<div class="eq-entry"><strong>${esc(KIND[e.kind])}</strong> ${e.kind === "defect" && e.stops_use ? chip(["bad", "Stopped use"]) : ""}
      <small>${esc(dateText(e.entry_date))} · logged by ${esc(e.staff_name)}</small>
      ${entryBody(item, e)}
      ${e.history.length ? `<p class="eq-muted">Corrected ${esc(stampText(e.corrected_at))} by ${esc(e.corrected_by_name)}: ${esc(e.correction_reason)}</p>
        <details><summary>Earlier version${e.history.length > 1 ? "s" : ""}</summary>${e.history.map((h) => `<div class="eq-old"><small>${esc(dateText(h.entry_date))} · saved ${esc(stampText(h.created_at))} by ${esc(h.staff_name)}</small>${entryBody(item, h)}</div>`).join("")}</details>` : ""}
      ${e.can_correct && item.status !== "retired" ? `<div class="eq-actions"><button type="button" class="eq-btn" data-correct="${esc(e.id)}">Correct this entry</button></div>` : ""}</div>`;
  }

  function showItem(item) {
    const leader = list.role !== "employee";
    const owner = list.role === "owner";
    const retired = item.status === "retired";
    const facts = [["Make and model", item.make_model], ["Serial number", item.serial_number], ["Kept at", item.location], ["Manual", item.manual_ref], ["Limits on use", item.use_limits], ["Notes", item.notes],
      ["Meter", item.has_meter ? (item.meter ? `${hoursText(item.meter.hours)} on ${dateText(item.meter.date)}` : "no reading yet") : null], ["Last service", item.last_service ? dateText(item.last_service) : "none logged"], ["Retired because", item.retired_reason]].filter(([, v]) => v);
    root.innerHTML = `
      <div><button type="button" class="eq-btn" data-list>${icon("chevronLeft", 16)} All equipment</button></div>
      <section class="eq-card ${item.usable || retired ? "" : "bad"}">
        <h2>${esc(item.name)}</h2>
        <p style="margin:6px 0;">${chip(STATUS[item.status])}</p>
        ${item.status === "not_released" ? `<p>The owner hasn't released this for use yet.</p>` : ""}
        ${item.status === "on_hold" ? item.holds.map((h) => `<p>${esc(h.description)} <small>${esc(dateText(h.entry_date))}</small></p>`).join("") + `<p class="eq-muted">Logging a repair doesn't put it back in service. The owner has to approve that.</p>` : ""}
        ${facts.map(([k, v]) => `<p><span class="eq-muted">${k}:</span> ${esc(v)}</p>`).join("")}
        ${retired ? "" : `<div class="eq-actions">
          <button type="button" class="eq-btn danger" data-log="defect">${icon("alert", 16)} Report a problem</button>
          <button type="button" class="eq-btn" data-log="service">Log service</button>
          <button type="button" class="eq-btn" data-log="repair">Log repair</button>
          ${item.has_meter ? `<button type="button" class="eq-btn" data-log="reading">Log hours</button>` : ""}
          ${owner && !item.usable ? `<button type="button" class="eq-btn primary" data-release>Return to service</button>` : ""}
        </div>`}
        ${leader ? `<div class="eq-actions">
          ${retired ? `<button type="button" class="eq-btn" data-restore>Bring back</button>` : `
          <button type="button" class="eq-btn" data-hold>Take out of service</button>
          <button type="button" class="eq-btn" data-edit>Edit details</button>
          <button type="button" class="eq-btn" data-retire>Retire</button>`}</div>` : ""}
      </section>
      ${item.defects.length ? `<section class="eq-card"><h3>Open problems</h3>${item.defects.map((d) => `<div class="eq-entry"><p>${esc(d.description)}</p>
        <small>${esc(dateText(d.entry_date))}${d.repair_logged ? " · repair logged, waiting for approval" : ""}</small>
        ${leader && !d.stops_use && !retired ? `<div class="eq-actions"><button type="button" class="eq-btn" data-close="${esc(d.id)}">Close problem</button></div>` : ""}</div>`).join("")}</section>` : ""}
      <section class="eq-card"><h3>Maintenance</h3>
        ${item.schedules.length ? item.schedules.map((t) => taskHtml(item, t, leader, owner)).join("") : `<p class="eq-muted">No maintenance tasks yet.</p>`}
        ${leader && !retired ? `<div class="eq-actions"><button type="button" class="eq-btn" data-task="">${icon("plus", 16)} Add a task</button></div>` : ""}</section>
      <section class="eq-card"><h3>History</h3>${item.log.length ? item.log.map((e) => entryHtml(item, e)).join("") : `<p class="eq-muted">Nothing logged yet.</p>`}</section>`;

    const task = (id) => item.schedules.find((t) => t.id === id);
    on("[data-list]", showList);
    on("[data-log]", (el) => logForm(item, el.dataset.log));
    on("[data-correct]", (el) => { const e = item.log.find((x) => x.id === el.dataset.correct); logForm(item, e.kind, e); });
    on("[data-edit]", () => equipmentForm(item));
    on("[data-task]", (el) => taskForm(item, task(el.dataset.task)));
    on("[data-hold]", () => noteForm(item, { title: "Take out of service", label: "Why?", button: "Take out of service", body: { action: "hold" } }));
    on("[data-retire]", () => noteForm(item, { title: "Retire this equipment", intro: "Its history is kept.", label: "Why?", button: "Retire", body: { action: "retire" } }));
    on("[data-restore]", () => noteForm(item, { title: "Bring back this equipment", intro: "It stays out of service until the owner returns it to service.", button: "Bring back", body: { action: "restore" } }));
    on("[data-close]", (el) => noteForm(item, { title: "Close problem", label: "What was checked?", button: "Close problem", body: { action: "close_defect", defect_id: el.dataset.close } }));
    on("[data-untask]", (el) => noteForm(item, { title: `Remove "${task(el.dataset.untask).task}"?`, intro: "Past service entries are kept.", button: "Remove task", body: { action: "remove_schedule", schedule_id: el.dataset.untask } }));
    on("[data-release]", () => noteForm(item, {
      title: "Return to service",
      intro: item.holds.length ? `This clears: ${item.holds.map((h) => h.description).join("; ")}` : "This is its first release for use.",
      label: "What was inspected or tested, and by whom?", button: "Return to service",
      body: { action: "release", seen_holds: item.holds.map((h) => h.id) },
    }));
    on("[data-verify]", (el) => {
      const t = task(el.dataset.verify);
      showForm(item, {
        title: `Turn on reminder: ${t.task}`, button: "Turn on reminder",
        html: `${taskSummary(t)}
          <label>Manual and page you checked<input name="manual_ref" value="${esc(t.manual_ref)}" required maxlength="500"></label>
          <label class="eq-check"><input type="checkbox" name="confirmed" required> I checked the first and repeat intervals in the manual for this exact model.</label>`,
        read: (f) => ({ action: "verify_schedule", schedule_id: t.id, seen_updated_at: t.updated_at, manual_ref: f.get("manual_ref"), confirmed: f.get("confirmed") === "on" }),
      });
    });
  }

  function taskSummary(t) {
    const rows = [["First service", [t.initial_hours != null && hoursText(t.initial_hours), t.initial_days != null && `${t.initial_days} days`]], ["Repeats", [t.every_hours != null && hoursText(t.every_hours), t.every_days != null && `${t.every_days} days`, t.season_day && `yearly by ${t.season_day}`]]];
    return rows.map(([k, v]) => `<p><span class="eq-muted">${k}:</span> ${esc(v.filter(Boolean).join(" or ") || "same as repeat")}</p>`).join("");
  }

  /* ---------------- forms ---------------- */

  /** One form at a time, in place of the screen. `read` turns FormData into the request body. */
  function showForm(item, { title, html, button, read, danger = false }) {
    root.innerHTML = `<form class="eq-card eq-form"><h2>${esc(title)}</h2>${item ? `<p class="eq-muted">${esc(item.name)}</p>` : ""}${html}
      <p class="eq-error" data-error role="alert" hidden></p>
      <div class="eq-actions"><button type="submit" class="eq-btn ${danger ? "danger" : "primary"}">${esc(button)}</button><button type="button" class="eq-btn" data-cancel>Cancel</button></div></form>`;
    window.scrollTo(0, 0);
    const form = root.querySelector("form");
    const submit = form.querySelector('[type="submit"]');
    const error = form.querySelector("[data-error]");
    on("[data-cancel]", () => (item ? openItem(item.id) : showList()));
    form.onsubmit = async (e) => {
      e.preventDefault();
      const data = new FormData(form);
      submit.disabled = true;
      error.hidden = true;
      try {
        const body = read(data);
        const file = data.get("file");
        if (file?.size) {
          submit.textContent = "Uploading…";
          body.receipt_path = await upload(request, file);
        }
        const saved = await call(request, API, item ? { ...body, id: item.id } : body);
        notify("Saved.");
        showItem(saved.item);
      } catch (err) {
        error.textContent = err.message;
        error.hidden = false;
        submit.disabled = false;
        submit.textContent = button;
        // A leader may confirm that a lower reading is a replaced meter, not a typo.
        const replaced = form.querySelector("[data-replaced]");
        if (err.data?.meter_conflict && replaced) replaced.hidden = false;
      }
    };
    return form;
  }

  function noteForm(item, { title, intro, label, button, body }) {
    showForm(item, {
      title, button,
      html: `${intro ? `<p>${esc(intro)}</p>` : ""}${label ? `<label>${esc(label)}<textarea name="note" required maxlength="1000"></textarea></label>` : ""}`,
      read: (f) => ({ ...body, note: f.get("note") || undefined }),
    });
  }

  function equipmentForm(item) {
    const v = (k) => esc(item?.[k]);
    showForm(item, {
      title: item ? "Edit details" : "Add equipment", button: "Save",
      html: `${item ? "" : `<p class="eq-muted">New equipment starts as "Do not use" until the owner returns it to service.</p>`}
        <label>Name<input name="name" value="${v("name")}" required maxlength="120"></label>
        <div class="eq-two"><label>Category<select name="category">${list.categories.map((c) => `<option ${c === (item?.category || "Other") ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
          <label>Kept at<input name="location" value="${v("location")}" maxlength="200"></label></div>
        <div class="eq-two"><label>Make and model<input name="make_model" value="${v("make_model")}" maxlength="200"></label>
          <label>Serial number<input name="serial_number" value="${v("serial_number")}" maxlength="120"></label></div>
        <label>Manual (link or where it's kept)<input name="manual_ref" value="${v("manual_ref")}" maxlength="500"></label>
        <label>Limits on use (the crew sees this)<textarea name="use_limits" maxlength="1000">${v("use_limits")}</textarea></label>
        <label>Notes (the crew sees this)<textarea name="notes" maxlength="1000">${v("notes")}</textarea></label>
        <label class="eq-check"><input type="checkbox" name="has_meter" ${item?.has_meter ? "checked" : ""}> It has an hour meter</label>`,
      read: (f) => ({ ...Object.fromEntries(f.entries()), action: "save_equipment", has_meter: f.get("has_meter") === "on" }),
    });
  }

  function taskForm(item, t) {
    const v = (k) => esc(t?.[k]);
    const number = (name, label, step) => `<label>${label}<input name="${name}" type="number" inputmode="decimal" min="${name === "start_hours" ? 0 : step}" step="${step}" value="${v(name)}"></label>`;
    showForm(item, {
      title: t ? "Edit maintenance task" : "Add a maintenance task", button: "Save task",
      html: `<p class="eq-muted">The reminder stays off until the owner checks these intervals against the manual.</p>
        <label>Task<input name="task" value="${v("task")}" required maxlength="200"></label>
        <fieldset><legend>First service, if the manual sets a different one</legend><div class="eq-two">${item.has_meter ? number("initial_hours", "After hours", 0.1) : ""}${number("initial_days", "After days", 1)}</div></fieldset>
        <fieldset><legend>Repeats (whichever comes first)</legend><div class="eq-two">${item.has_meter ? number("every_hours", "Every hours", 0.1) : ""}${number("every_days", "Every days", 1)}
          <label>Every year by (MM-DD)<input name="season_day" value="${v("season_day")}" placeholder="11-01" pattern="[0-9]{2}-[0-9]{2}" maxlength="5"></label></div></fieldset>
        <fieldset><legend>Count the first interval from</legend><div class="eq-two"><label>Date<input name="start_on" type="date" value="${esc(t?.start_on || list.today)}" required></label>${item.has_meter ? number("start_hours", "Meter hours then", 0.1) : ""}</div></fieldset>
        <label>Manual and page<input name="manual_ref" value="${v("manual_ref")}" maxlength="500"></label>`,
      read: (f) => ({ ...Object.fromEntries(f.entries()), action: "save_schedule", schedule_id: t?.id }),
    });
  }

  function logForm(item, kind, original = null) {
    const v = (k) => esc(original?.[k]);
    const area = (name, label, required) => `<label>${label}<textarea name="${name}" ${required ? "required" : ""} maxlength="1000">${v(name)}</textarea></label>`;
    const titles = { defect: "Report a problem", service: "Log service", repair: "Log repair", reading: "Log hours" };
    const form = showForm(item, {
      title: original ? `Correct: ${KIND[kind]}` : titles[kind],
      button: original ? "Save correction" : kind === "defect" ? "Send report" : "Save",
      html: `
        ${original ? `<p class="eq-muted">The earlier version is kept in the history.</p><label>Why are you correcting it?<input name="correction_reason" required maxlength="300"></label>` : ""}
        ${kind === "defect" ? area("description", "What's wrong?", true) : ""}
        ${kind === "defect" && !original ? `<fieldset><legend>Can it still be used safely?</legend>
          <label class="eq-check"><input type="radio" name="stops" value="yes" checked> No, or not sure. Stop using it.</label>
          <label class="eq-check"><input type="radio" name="stops" value="no"> Yes, it's minor.</label></fieldset>` : ""}
        ${kind === "defect" ? area("action_taken", "What did you do about it? (unplugged, tagged, moved)") : ""}
        ${kind === "service" && item.schedules.length ? `<fieldset><legend>Which tasks were done?</legend>${item.schedules.map((s) => `<label class="eq-check"><input type="checkbox" name="schedule_ids" value="${esc(s.id)}" ${original?.schedule_ids.includes(s.id) ? "checked" : ""}> ${esc(s.task)}</label>`).join("")}</fieldset>` : ""}
        ${kind === "repair" && !original && item.defects.length ? `<label>Which problem was it for?<select name="defect_id"><option value="">None of these</option>${item.defects.map((d, i) => `<option value="${esc(d.id)}" ${i === 0 && item.defects.length === 1 ? "selected" : ""}>${esc(String(d.description).slice(0, 80))}</option>`).join("")}</select></label>` : ""}
        ${kind === "service" || kind === "repair" ? area("action_taken", kind === "service" ? "What was done?" : "What was repaired?", true) : ""}
        <div class="eq-two"><label>Date<input name="entry_date" type="date" value="${esc(original?.entry_date || list.today)}" max="${esc(list.today)}" required></label>
          ${item.has_meter ? `<label>Hours on the meter<input name="meter_hours" type="number" inputmode="decimal" min="0" step="0.1" value="${v("meter_hours")}" ${kind === "reading" ? "required" : ""}></label>` : ""}</div>
        ${item.has_meter && list.role !== "employee" ? `<label class="eq-check" data-replaced hidden><input type="checkbox" name="meter_replaced"> The number is right: the meter was replaced or reset.</label>` : ""}
        ${kind === "service" || kind === "repair" ? `${area("parts", "Parts used")}<label>Who did the work, if it wasn't you?<input name="performed_by" value="${v("performed_by")}" maxlength="120"></label>` : ""}
        ${area("notes", "Notes")}
        ${kind === "reading" ? "" : `<label>Photo or receipt (optional)<input name="file" type="file" accept="image/*,application/pdf"></label>`}
        ${kind === "repair" && !item.usable ? `<p class="eq-muted">This stays out of service until the owner approves it.</p>` : ""}`,
      read: (f) => ({
        action: original ? "correct" : "log", kind, entry_id: original?.id,
        correction_reason: f.get("correction_reason") || undefined,
        entry_date: f.get("entry_date"), meter_hours: f.get("meter_hours") || null,
        description: f.get("description"), action_taken: f.get("action_taken"), parts: f.get("parts"), notes: f.get("notes"), performed_by: f.get("performed_by"),
        schedule_ids: f.getAll("schedule_ids"), defect_id: f.get("defect_id") || null, stops_use: f.get("stops") !== "no",
        meter_replaced: f.get("meter_replaced") === "on", receipt_path: original?.receipt_path || null,
      }),
    });
    form.querySelector("textarea, input")?.focus();
  }

  showList();
}
