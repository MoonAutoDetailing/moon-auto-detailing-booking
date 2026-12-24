// Crew app side of incident reports (imported by staff.html): the report form and "My reports".
// What's typed stays in memory while the page is open, so switching tabs doesn't lose it, but
// it is never written to the phone: an injury report is private.

const TYPES = [
  ["injury", "Injury or exposure"],
  ["near_miss", "Near miss or unsafe condition"],
  ["property_damage", "Vehicle or property damage"],
  ["tool_damage", "Tool or equipment damage"],
];
const TYPE_LABEL = Object.fromEntries(TYPES);
const CARE = [["unknown", "Not sure yet"], ["none", "None needed"], ["first_aid", "First aid"], ["doctor", "Doctor or urgent care"], ["hospital", "Hospital or ambulance"]];
const STATUS = { new: ["warn", "Sent"], reviewing: ["info", "Being reviewed"], closed: ["ok", "Closed"] };
const MAX_PHOTOS = 10;

const nyDate = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const nyTime = (d = new Date()) => d.toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" });

export function createIncidentReports({ app, api, toast, icon, esc, timeOf, compressImage, putToSignedUrl }) {
  let draft = null; // { client_key, f: { field: value }, types: Set, photos: [{ blob, type, preview, path? }] }
  let onBack = () => {};
  let jobs = [];
  let mine = null;
  let sent = null;
  let adding = null; // { id, note, photos } while adding to an earlier report
  let busy = false;
  const active = () => !!app.querySelector("[data-incident-page]");

  const newDraft = () => ({
    client_key: crypto.randomUUID(),
    types: new Set(),
    photos: [],
    f: { date: nyDate(), time: nyTime(), out_of_use: "na", medical_care: "unknown" },
  });
  const dropPhotos = (list) => list.forEach((p) => URL.revokeObjectURL(p.preview));

  function open({ job, onBack: back }) {
    onBack = back;
    sent = null;
    adding = null;
    draft ||= newDraft();
    if (job) {
      Object.assign(draft.f, { booking_id: job.id });
      draft.f.location ||= job.service_address || "";
      jobs = [job];
    }
  }

  /* ---------- photos ---------- */

  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.multiple = true;
  input.className = "hidden";
  document.body.appendChild(input);
  let photoTarget = null;
  function pickPhotos(target) {
    photoTarget = target;
    input.value = "";
    input.click();
  }
  input.onchange = async () => {
    const target = photoTarget;
    for (const file of [...input.files]) {
      if (target.photos.length >= MAX_PHOTOS) { toast(`Up to ${MAX_PHOTOS} photos at a time.`, true); break; }
      const photo = await compressImage(file);
      target.photos.push({ ...photo, preview: URL.createObjectURL(photo.blob) });
    }
    drawPhotos(target);
  };
  function drawPhotos(target) {
    const el = app.querySelector("[data-incident-photos]");
    if (!el || target !== (adding || draft)) return;
    el.innerHTML = target.photos.map((p, i) => `<div class="ph"><img src="${p.preview}" alt="Photo ${i + 1}" />
      <button type="button" data-rm="${i}" aria-label="Remove photo ${i + 1}"><span>${icon("x", 16)}</span></button></div>`).join("");
    el.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => {
      if (busy) return;
      dropPhotos(target.photos.splice(Number(b.dataset.rm), 1));
      drawPhotos(target);
    }));
  }
  /** Uploads what isn't uploaded yet and returns every path; a retry skips finished ones. */
  async function uploadAll(target, onProgress) {
    for (const [i, p] of target.photos.entries()) {
      if (p.path) continue;
      onProgress(`Uploading photo ${i + 1} of ${target.photos.length}…`);
      const signed = await api("/api/staff-incidents", { method: "POST", body: { action: "sign", content_type: p.type } });
      await putToSignedUrl(signed.upload_url, p.blob, p.type);
      p.path = signed.path;
    }
    return target.photos.map((p) => p.path);
  }

  /* ---------- page ---------- */

  const field = (name, label, { rows, hint, ...attrs } = {}) => {
    const at = Object.entries(attrs).map(([k, v]) => (v === true ? k : `${k}="${esc(v)}"`)).join(" ");
    const value = esc(draft.f[name] ?? "");
    return `<label class="field" for="inc-${name}">${label}</label>${rows
      ? `<textarea class="in" id="inc-${name}" name="${name}" rows="${rows}" ${at}>${value}</textarea>`
      : `<input class="in" id="inc-${name}" name="${name}" value="${value}" ${at} />`}${hint ? `<p class="muted" style="margin:4px 0 0;font-size:12.5px;">${hint}</p>` : ""}`;
  };
  const select = (name, label, options) => `<label class="field" for="inc-${name}">${label}</label>
    <select class="in" id="inc-${name}" name="${name}">${options.map(([v, l]) => `<option value="${esc(v)}" ${String(draft.f[name] ?? "") === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;

  function formHtml() {
    const today = nyDate();
    return `
      <form id="incidentForm" novalidate>
        <div class="panel">
          <h3>What kind of incident?</h3>
          <p class="muted" style="margin:0 0 8px;font-size:13px;">Pick all that apply.</p>
          ${TYPES.map(([k, l]) => `<label class="step"><input type="checkbox" data-type="${k}" ${draft.types.has(k) ? "checked" : ""} /><span>${l}</span></label>`).join("")}
        </div>
        <div class="panel">
          <h3>What happened</h3>
          <div class="row2">
            <div>${field("date", "Date", { type: "date", max: today })}</div>
            <div>${field("time", "Time", { type: "time" })}</div>
          </div>
          <div data-job-pick></div>
          ${field("location", "Where", { placeholder: "Address, or HQ, trailer, road", maxlength: 300 })}
          ${field("description", "What happened", { rows: 5, placeholder: "Only what you saw and know. For a near miss, say what almost happened.", hint: "Stick to the facts. No need to say whose fault it was." })}
          ${field("task", "What were you doing at the time? (optional)", { maxlength: 500 })}
          ${field("equipment", "Tool, product or vehicle involved (optional)", { placeholder: "Exact name or model if you know it", maxlength: 500 })}
          ${field("people", "People involved and witnesses (optional)", { maxlength: 1000 })}
        </div>
        <div class="panel" data-injury ${draft.types.has("injury") ? "" : "hidden"}>
          <h3>About the injury</h3>
          <p class="muted" style="margin:0;font-size:13px;">Only the owner can read this part and see the photos. Put health details here, not above. Leave blank what you don't know yet.</p>
          ${field("injured_person", "Who was hurt or exposed?", { maxlength: 200 })}
          ${field("injury_details", "What is the injury?", { rows: 3 })}
          ${select("medical_care", "Medical care so far", CARE)}
        </div>
        <div class="panel">
          <h3>What was done</h3>
          ${field("immediate_actions", "What did you do right away? (optional)", { rows: 3, placeholder: "e.g. stopped work, blocked off the area" })}
          ${select("out_of_use", "Is the tool, product or area kept out of use?", [["na", "Doesn't apply"], ["yes", "Yes, nobody can use it"], ["no", "No, not yet"]])}
          ${field("told", "Who have you told, and when? (optional)", { placeholder: "e.g. manager by phone, 2:15 pm", maxlength: 500 })}
          <label class="step"><input type="checkbox" name="emergency_called" ${draft.f.emergency_called ? "checked" : ""} /><span>911 was called</span></label>
        </div>
        <div class="panel">
          <h3>Photos (optional)</h3>
          <p class="muted" style="margin:0;font-size:13px;">Only if it's safe. Don't move or touch anything dangerous for a photo.</p>
          <div class="photos" data-incident-photos></div>
          <button class="btn block photo-add" type="button" data-add-photos>${icon("camera", 18)} Add photos</button>
        </div>
        <button class="btn primary block" type="submit" style="padding:16px;font-size:17px;">Send report</button>
        <p class="muted" style="margin:8px 2px 16px;font-size:13px;">Nobody gets in trouble for reporting. Once sent it can't be changed, but you can add to it.</p>
      </form>`;
  }

  const sentHtml = () => `
    <div class="panel" role="status">
      <h3>${icon("check", 18)} Report #${sent.number} sent</h3>
      <p style="margin:0;font-size:15px;">${sent.alerted ? "The owner has been emailed." : "We couldn't send the alert email."} <strong>Call the owner or your manager now</strong> if you haven't already.</p>
      <div class="actions"><button class="btn" type="button" data-another>Report something else</button></div>
    </div>`;

  function mineHtml() {
    if (!mine) return "";
    if (mine.error) return `<div class="panel"><h3>My reports</h3><p class="muted" style="margin:0;">${esc(mine.error)}</p></div>`;
    if (!mine.length) return "";
    return `<div class="panel"><h3>My reports</h3>${mine.map((r) => {
      const [tone, label] = STATUS[r.status] || STATUS.new;
      return `<div class="item" style="display:block;">
        <strong>#${r.number} · ${esc(r.types.map((t) => TYPE_LABEL[t] || t).join(", "))}</strong> <span class="chip ${tone}">${label}</span><br>
        <span class="muted">${esc(new Date(r.occurred_at).toLocaleDateString([], { timeZone: "America/New_York", month: "short", day: "numeric" }))}, ${esc(timeOf(r.occurred_at))} · ${esc(r.location)}</span>
        <div style="white-space:pre-wrap;margin-top:4px;">${esc(r.description)}</div>
        ${r.notes.map((n) => `<div class="muted" style="white-space:pre-wrap;margin-top:4px;">Added: ${esc(n.note)}</div>`).join("")}
        ${r.photos.length ? `<div class="photos">${r.photos.map((p) => `<a class="ph" href="${esc(p.url)}" target="_blank" rel="noopener"><img src="${esc(p.url)}" alt="Incident photo" /></a>`).join("")}</div>` : ""}
        ${r.status === "closed" ? "" : adding?.id === r.id ? `
          <form data-add-form>
            <label class="field" for="inc-add">What do you want to add?</label>
            <textarea class="in" id="inc-add" rows="3">${esc(adding.note)}</textarea>
            <div class="photos" data-incident-photos></div>
            <div class="actions"><button class="btn small" type="button" data-add-photos>${icon("camera", 16)} Photos</button>
              <button class="btn small primary" type="submit">Add to report</button><button class="btn small" type="button" data-add-cancel>Cancel</button></div>
          </form>` : `<div class="actions" style="margin-top:8px;"><button class="btn small" type="button" data-add-to="${esc(r.id)}">Add to this report</button></div>`}
      </div>`;
    }).join("")}</div>`;
  }

  function draw() {
    app.innerHTML = `
      <div data-incident-page>
        <button class="btn small" type="button" data-back style="margin-bottom:12px;">${icon("chevronLeft", 16)} Back</button>
        <h2 style="margin:0 0 10px;font-size:21px;">Report an incident</h2>
        <div class="banner">${icon("alert", 18)}<span>Someone hurt or in danger? Call 911 and get people safe first. Then call the owner or your manager. This form comes after.</span></div>
        ${sent ? sentHtml() : adding ? "" : formHtml()}
        ${mineHtml()}
      </div>`;
    wire();
  }

  function drawJobPick() {
    const el = app.querySelector("[data-job-pick]");
    if (!el) return;
    if (!jobs.length) { el.innerHTML = ""; return; }
    el.innerHTML = select("booking_id", "Which job?", [["", "Not on a job"], ...jobs.map((j) => [j.id, `${timeOf(j.scheduled_start)} · ${j.customer_name}`])]);
    el.querySelector("select").onchange = (e) => {
      draft.f.booking_id = e.target.value;
      const job = jobs.find((j) => j.id === e.target.value);
      const where = app.querySelector("#inc-location");
      if (job?.service_address && !where.value.trim()) where.value = draft.f.location = job.service_address;
    };
  }
  async function loadJobs() {
    const date = draft.f.date;
    if (!date) return;
    try {
      const data = await api(`/api/staff-jobs?date=${encodeURIComponent(date)}`);
      if (draft.f.date !== date) return;
      const picked = jobs.find((j) => j.id === draft.f.booking_id);
      jobs = data.jobs;
      if (picked && !jobs.some((j) => j.id === picked.id)) jobs = [picked, ...jobs];
      if (active()) drawJobPick();
    } catch {} // the job is optional; the report still goes through without it
  }
  async function loadMine() {
    try { mine = (await api("/api/staff-incidents")).incidents; }
    catch (err) { mine = Object.assign([], { error: err.message }); }
  }

  const wireAddTo = () => app.querySelectorAll("[data-add-to]").forEach((b) => (b.onclick = () => {
    if (busy) return;
    if (adding) dropPhotos(adding.photos);
    adding = { id: b.dataset.addTo, note: "", photos: [] };
    draw();
    app.querySelector("#inc-add").focus();
  }));

  function wire() {
    app.querySelector("[data-back]").onclick = () => { if (!busy) onBack(); };
    app.querySelector("[data-another]")?.addEventListener("click", () => { sent = null; draw(); loadJobs(); window.scrollTo(0, 0); });
    wireAddTo();
    app.querySelector("[data-add-photos]")?.addEventListener("click", () => { if (!busy) pickPhotos(adding || draft); });

    const addForm = app.querySelector("[data-add-form]");
    if (addForm) {
      drawPhotos(adding);
      addForm.querySelector("textarea").oninput = (e) => { adding.note = e.target.value; };
      addForm.querySelector("[data-add-cancel]").onclick = () => { if (busy) return; dropPhotos(adding.photos); adding = null; draw(); };
      addForm.onsubmit = submitAddition;
    }

    const form = app.querySelector("#incidentForm");
    if (!form) return;
    drawJobPick();
    drawPhotos(draft);
    form.addEventListener("input", (e) => {
      const { name, type, checked, value } = e.target;
      if (name) draft.f[name] = type === "checkbox" ? checked : value;
    });
    form.querySelector("#inc-date").addEventListener("change", loadJobs);
    form.querySelectorAll("[data-type]").forEach((cb) => (cb.onchange = () => {
      draft.types[cb.checked ? "add" : "delete"](cb.dataset.type);
      form.querySelector("[data-injury]").hidden = !draft.types.has("injury");
    }));
    form.onsubmit = submitReport;
  }

  /** Runs a send with the button showing progress; everything typed stays if it fails. */
  async function sending(btn, work) {
    const label = btn.textContent;
    busy = true;
    btn.disabled = true;
    try { await work((msg) => { btn.textContent = msg; }); }
    catch (err) {
      toast(`Not sent: ${err.message}. Try again, or call the owner or your manager.`, true);
      btn.disabled = false;
      btn.textContent = label;
    } finally { busy = false; }
  }

  async function submitReport(e) {
    e.preventDefault();
    if (busy) return;
    const f = draft.f;
    const need = !draft.types.size ? ["Choose what kind of incident it was.", "[data-type]"]
      : !f.date || !f.time ? ["Enter the date and time it happened.", "#inc-date"]
      : !f.location?.trim() ? ["Enter where it happened.", "#inc-location"]
      : !f.description?.trim() ? ["Describe what happened.", "#inc-description"] : null;
    if (need) { toast(need[0], true); app.querySelector(need[1]).focus(); return; }
    await sending(e.target.querySelector('button[type="submit"]'), async (say) => {
      const report = draft;
      const photos = await uploadAll(report, say);
      say("Sending…");
      const saved = await api("/api/staff-incidents", {
        method: "POST",
        body: { ...f, action: "report", client_key: report.client_key, types: [...report.types], photos },
      });
      sent = saved;
      dropPhotos(report.photos);
      draft = newDraft();
      jobs = [];
      const here = active();
      await loadMine();
      if (here && active()) { draw(); window.scrollTo(0, 0); }
      else toast(`Report #${saved.number} sent.`);
    });
  }

  async function submitAddition(e) {
    e.preventDefault();
    if (busy) return;
    const item = adding;
    if (!item.note.trim() && !item.photos.length) { toast("Write what you want to add, or add a photo.", true); return; }
    await sending(e.target.querySelector('button[type="submit"]'), async (say) => {
      const photos = await uploadAll(item, say);
      say("Sending…");
      await api("/api/staff-incidents", { method: "POST", body: { action: "add", id: item.id, note: item.note, photos } });
      dropPhotos(item.photos);
      adding = null;
      toast("Added to your report. If it's urgent, call the owner too.");
      await loadMine();
      if (active()) draw();
    });
  }

  async function render() {
    draft ||= newDraft();
    mine = null;
    draw();
    loadJobs();
    const page = app.querySelector("[data-incident-page]");
    await loadMine();
    // Fill in "My reports" without redrawing the form someone may already be typing in.
    if (!page.isConnected) return;
    page.insertAdjacentHTML("beforeend", mineHtml());
    wireAddTo();
  }

  return { open, render };
}
