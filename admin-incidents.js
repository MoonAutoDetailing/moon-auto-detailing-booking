// Admin side of incident reports (imported by admin.html): the list, one report, and its
// follow-up. The server decides what each person gets; managers never receive the owner's part.

const TYPE_LABEL = {
  injury: "Injury or exposure",
  near_miss: "Near miss or unsafe condition",
  property_damage: "Vehicle or property damage",
  tool_damage: "Tool or equipment damage",
};
const CARE = { none: "None needed", first_aid: "First aid", doctor: "Doctor or urgent care", hospital: "Hospital or ambulance", unknown: "Not sure at the time of the report" };
const OUT_OF_USE = { yes: "Yes, nobody can use it", no: "Not yet", na: "Doesn't apply" };
const STATUS = { new: ["pending", "New"], reviewing: ["confirmed", "In review"], closed: ["completed", "Closed"] };
const SEVERITY = [["S1", "S1: knowledge or training gap"], ["S2", "S2: preventable violation"], ["S3", "S3: serious risk"], ["S4", "S4: critical danger"]];

const STYLE = `
.inc-row { display: grid; gap: 3px; width: 100%; text-align: left; font: inherit; color: inherit; cursor: pointer; margin-bottom: 10px; }
.inc-row small, .inc-dl dt { color: var(--ux-muted); font-size: 13px; }
.inc-dl { display: grid; grid-template-columns: minmax(110px, 170px) minmax(0, 1fr); gap: 8px 14px; margin: 0; font-size: 14px; }
.inc-dl dd { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.inc-photos { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 8px; margin-top: 12px; }
.inc-photos img { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 10px; display: block; }
.inc-stack > * { margin-bottom: 12px; }
.inc-stack h3 { margin: 0 0 10px; font-size: 16px; }
body.ux .inc-stack .ux-card.ux-form { padding: 14px; }
body.ux .inc-stack > .ux-form { padding: 0; }
.inc-stack .ux-banner a { color: inherit; }
.inc-log { margin: 0; padding: 0; list-style: none; font-size: 14px; }
.inc-log li { padding: 8px 0; border-top: 1px solid var(--ux-line); white-space: pre-wrap; }
.inc-log li:first-child { border-top: none; }
.inc-log small { color: var(--ux-muted); display: block; }
`;

export function renderIncidentsView(container, { adminFetch, icon, esc, banner, confirm }) {
  if (!document.getElementById("inc-style")) {
    const s = document.createElement("style");
    s.id = "inc-style";
    s.textContent = STYLE;
    document.head.appendChild(s);
  }
  const wrapper = document.createElement("div");
  wrapper.className = "ux-page";
  container.appendChild(wrapper);

  let list = [];
  let segment = "open";
  const when = (iso) => new Date(iso).toLocaleString([], { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  const dateOnly = (d) => new Date(d + "T12:00:00Z").toLocaleDateString([], { timeZone: "UTC", month: "short", day: "numeric" });
  const types = (r) => r.types.map((t) => TYPE_LABEL[t] || t).join(", ");
  const pill = (r) => `<span class="ux-pill ${STATUS[r.status][0]} plain">${STATUS[r.status][1]}</span>`;

  async function call(method, url, body) {
    const res = await adminFetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || "Request failed");
    return d;
  }
  const failed = (err, retry) => {
    wrapper.innerHTML = `<div class="ux-empty">${esc(err.message)}<br><br><button type="button" class="ux-btn" data-retry>Try again</button></div>`;
    wrapper.querySelector("[data-retry]").onclick = retry;
  };

  /* ---------- list ---------- */

  async function loadList() {
    wrapper.innerHTML = "<p style='margin:0;'>Loading…</p>";
    try { list = (await call("GET", "/api/admin-incidents")).incidents; drawList(); }
    catch (err) { failed(err, loadList); }
  }

  function drawList() {
    const open = list.filter((r) => r.status !== "closed");
    const closed = list.filter((r) => r.status === "closed");
    const rows = segment === "open" ? open : closed;
    wrapper.innerHTML = `
      <div class="ux-seg">
        <button type="button" data-seg="open" class="${segment === "open" ? "on" : ""}">Open <b>${open.length}</b></button>
        <button type="button" data-seg="closed" class="${segment === "closed" ? "on" : ""}">Closed <b>${closed.length}</b></button>
      </div>
      ${rows.map((r) => `
        <button type="button" class="ux-card inc-row" data-open="${esc(r.id)}">
          <span><strong>#${r.number} · ${esc(types(r))}</strong> ${pill(r)}${r.unread ? ` <span class="ux-pill cancelled plain">Not read yet</span>` : ""}</span>
          <small>${esc(when(r.occurred_at))} · ${esc(r.location)}</small>
          <small>Reported by ${esc(r.reported_by)}${r.severity ? ` · ${esc(r.severity)}` : ""}${r.follow_up_on && r.status !== "closed" ? ` · follow up ${esc(dateOnly(r.follow_up_on))}` : ""}</small>
        </button>`).join("") || `<div class="ux-empty">${segment === "open" ? "No open incidents. New reports from the crew show up here." : "No closed incidents yet."}</div>`}`;
    wrapper.querySelectorAll("[data-seg]").forEach((b) => (b.onclick = () => { segment = b.dataset.seg; drawList(); }));
    wrapper.querySelectorAll("[data-open]").forEach((b) => (b.onclick = () => openIncident(b.dataset.open)));
  }

  /* ---------- one incident ---------- */

  async function openIncident(id) {
    wrapper.innerHTML = "<p style='margin:0;'>Loading…</p>";
    window.scrollTo(0, 0);
    try { drawIncident((await call("GET", `/api/admin-incidents?id=${encodeURIComponent(id)}`)).incident); }
    catch (err) { failed(err, () => openIncident(id)); }
  }

  function drawIncident(r) {
    const owner = r.private !== null;
    const p = r.private || {};
    const injury = r.types.includes("injury");
    const closed = r.status === "closed";
    const off = closed ? "disabled" : "";
    const dl = (rows) => `<dl class="inc-dl">${rows.filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`;
    const area = (name, label, value, rows = 2) => `<label>${label}<textarea name="${name}" rows="${rows}" ${off}>${esc(value || "")}</textarea></label>`;
    const input = (name, label, value, type = "text") => `<label>${label}<input name="${name}" type="${type}" value="${esc(value || "")}" ${off}></label>`;
    const select = (name, label, value, options) => `<label>${label}<select name="${name}" ${off}><option value="">Not decided</option>${options.map(([v, l]) => `<option value="${v}" ${v === value ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>`;
    const job = r.booking ? [r.booking.customer, r.booking.vehicle, when(r.booking.scheduled_start)].filter(Boolean).join(" · ") : null;

    wrapper.innerHTML = `
      <div class="inc-stack">
        <div><button type="button" class="ux-btn" data-list>${icon("chevronLeft", 16)} All incidents</button></div>
        ${injury && owner && !closed && !p.osha_status ? `<div class="ux-banner">${icon("alert", 18)}<span>Tell your workers' comp insurer right away. A death must be reported to OSHA within 8 hours, and an inpatient hospital stay, amputation or loss of an eye within 24 hours. <a href="https://www.osha.gov/report" target="_blank" rel="noopener">How to report to OSHA</a></span></div>` : ""}
        ${r.owner_has_more ? `<div class="ux-banner">${icon("alert", 18)}<span>Someone was hurt or exposed. The injury details and photos are with the owner only.</span></div>` : ""}
        <section class="ux-card">
          <div class="ux-card-head"><div><h3>#${r.number} · ${esc(types(r))} ${pill(r)}</h3><small>Reported by ${esc(r.reported_by)}, ${esc(when(r.created_at))}</small></div></div>
          ${dl([
            ["When", when(r.occurred_at)], ["Where", r.location], ["Job", job], ["What happened", r.description],
            ["Doing at the time", r.task], ["Tool, product or vehicle", r.equipment], ["People and witnesses", r.people],
            ["Done right away", r.immediate_actions], ["Kept out of use", OUT_OF_USE[r.out_of_use]], ["Told so far", r.told],
            ["911 called", r.emergency_called ? "Yes" : "No"],
          ])}
          ${r.photos.length ? `<div class="inc-photos">${r.photos.map((x, i) => `<a href="${esc(x.url)}" target="_blank" rel="noopener"><img src="${esc(x.url)}" alt="Incident photo ${i + 1}"></a>`).join("")}</div>` : ""}
        </section>
        ${injury && owner ? `<section class="ux-card"><h3>Injury details (owner only)</h3>
          ${dl([["Who", p.injured_person || "Not given"], ["Injury", p.injury_details || "Not given"], ["Medical care", CARE[p.medical_care] || "Not given"]])}</section>` : ""}
        <form class="ux-form" data-follow-up>
          <section class="ux-card ux-form">
            <h3>Follow-up</h3>
            ${injury ? `<p class="ux-footnote">Managers can read this section. Keep health details out of it.</p>` : ""}
            <div class="ux-form-row">${select("severity", "Severity", r.severity, SEVERITY)}${input("responsible", "Who is responsible for the fix", r.responsible)}${input("follow_up_on", "Follow up on", r.follow_up_on, "date")}</div>
            ${area("restriction", "What stays stopped for now (job, equipment, task)", r.restriction)}
            ${area("instructions_used", "Instructions or SOP version in use", r.instructions_used, 1)}
            ${area("root_cause", "Cause (instructions, equipment, training, time pressure…)", r.root_cause)}
            ${area("corrective_actions", "Corrective actions, including training or maintenance", r.corrective_actions)}
            ${area("return_criteria", "Needed before work resumes", r.return_criteria)}
            ${area("closure_evidence", "How you checked the fix worked", r.closure_evidence)}
          </section>
          ${owner ? `<section class="ux-card ux-form" data-private>
            <h3>Insurance and official reports (owner only)</h3>
            <div class="ux-form-row">${input("carrier_notified_on", "Insurer notified on", p.carrier_notified_on, "date")}
              ${select("osha_status", "OSHA report", p.osha_status, [["not_required", "Checked: not required"], ["reported", "Reported"]])}
              ${input("osha_reported_on", "Reported to OSHA on", p.osha_reported_on, "date")}</div>
            ${area("claim_notes", "Notes (claim numbers, times, who you spoke to)", p.claim_notes, 3)}
          </section>` : ""}
          <div class="ux-form-actions">
            ${closed ? (owner ? `<button type="button" class="ux-btn" data-reopen>Reopen</button>` : "") : `
              <button type="submit" class="ux-btn ux-btn-primary">Save follow-up</button>
              ${owner ? `<button type="button" class="ux-btn" data-close-incident>Close incident</button>` : ""}`}
          </div>
          ${!closed && !owner ? `<p class="ux-footnote">The owner closes incidents once the fix is checked.</p>` : ""}
        </form>
        ${r.updates.length ? `<section class="ux-card"><h3>History</h3><ul class="inc-log">${r.updates.map((u) => `<li>${u.note ? esc(u.note) : `Updated: ${esc(u.changed.join(", "))}`}<small>${esc(u.author || "Unknown")}, ${esc(when(u.created_at))}${u.owner_only ? " · owner only" : ""}</small></li>`).join("")}</ul></section>` : ""}
      </div>`;

    wrapper.querySelector("[data-list]").onclick = loadList;
    const form = wrapper.querySelector("[data-follow-up]");
    const read = () => {
      const body = { id: r.id, version: r.version };
      form.querySelectorAll("[name]").forEach((el) => {
        if (el.closest("[data-private]")) (body.private ||= {})[el.name] = el.value;
        else body[el.name] = el.value;
      });
      return body;
    };
    const save = async (body, done) => {
      const buttons = form.querySelectorAll("button");
      buttons.forEach((b) => (b.disabled = true));
      try {
        drawIncident((await call("PATCH", "/api/admin-incidents", body)).incident);
        banner(done, "success");
      } catch (err) {
        banner(err.message, "error");
        buttons.forEach((b) => (b.disabled = false));
      }
    };
    form.onsubmit = (e) => { e.preventDefault(); save(read(), "Follow-up saved."); };
    form.querySelector("[data-close-incident]")?.addEventListener("click", async () => {
      const body = read();
      if (await confirm(`Close incident #${r.number}? The crew can't add to it after this. You can reopen it.`, { okLabel: "Close incident" })) save({ ...body, status: "closed" }, "Incident closed.");
    });
    form.querySelector("[data-reopen]")?.addEventListener("click", () => save({ id: r.id, version: r.version, status: "reviewing" }, "Incident reopened."));
  }

  loadList();
}
