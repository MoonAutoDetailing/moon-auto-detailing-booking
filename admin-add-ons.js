// Admin side of booking add-ons (imported by admin.html):
//   renderAddOnsView      Setup → Add-ons: edit prices, minutes, packages, photos; switch on/off
//   createAdminAddOnPicker the add-on checklist used by "Book a customer" and by a booking card
//   buildBookingAddOnsPanel a booking card's "Add-ons & customer photos": edit add-ons, set quote
//                           prices, see the customer's photos
// Pricing and rules come from /lib/addOns.js, the same code the server uses.

import { computeAddOns, eligibleAddOns, sectionsFor, dropDependents, priceLabel, describeLine } from "/lib/addOns.js";

const SIZES = ["compact", "midsized", "oversized"];
const TYPE_LABELS = {
  by_size: "Price by vehicle size",
  flat: "One flat price",
  per_unit: "Per item (spots, lights…)",
  per_section: "Per section (carpet, seats…)",
  quote: "Custom quote"
};
const money = (n) => `$${Number(n).toFixed(2)}`;
const escDefault = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const STYLE = `
.aao-pick { display: grid; gap: 6px; margin-top: 8px; }
.aao-group { display: flex; align-items: center; gap: 10px; width: 100%; padding: 10px 12px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.2); background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.aao-group.open { border-color: #7fb8e6; }
.aao-group .t { flex: 1; font-weight: 600; }
.aao-group .s { font-size: 12.5px; opacity: .8; }
.aao-group svg { transition: transform .15s; opacity: .7; }
.aao-group.open svg { transform: rotate(180deg); }
.aao-row { border: 1px solid rgba(255,255,255,0.14); border-radius: 10px; padding: 8px 10px; }
.aao-row.on { border-color: #7fb8e6; background: rgba(127,184,230,0.08); }
.aao-row label.aao-head { display: flex; gap: 10px; align-items: center; cursor: pointer; }
.aao-row input[type=checkbox] { width: auto; margin: 0; }
.aao-row .aao-name { flex: 1; }
.aao-row .aao-name small { display: block; opacity: .7; font-size: 12px; }
.aao-row .aao-price { font-size: 13px; opacity: .85; white-space: nowrap; }
.aao-sub { margin: 8px 0 2px 28px; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 13px; }
.aao-chip { padding: 6px 10px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.25); background: transparent; color: inherit; font: inherit; font-size: 13px; cursor: pointer; }
.aao-chip[aria-pressed="true"] { background: #7fb8e6; border-color: #7fb8e6; color: #08131f; font-weight: 600; }
.aao-qty { width: 34px; height: 34px; border-radius: 50%; border: 1px solid rgba(255,255,255,0.3); background: transparent; color: inherit; font-size: 17px; cursor: pointer; }
.aao-tag { display: inline-block; font-size: 11px; padding: 1px 6px; border-radius: 6px; background: rgba(255,255,255,0.12); margin-left: 6px; vertical-align: 1px; }
.aao-tag.off { background: rgba(255,198,92,0.2); color: #ffc65c; }
.aao-tag.quote { background: rgba(127,184,230,0.2); color: #9fd0ff; }
.aao-total { margin-top: 8px; font-size: 13px; opacity: .9; }
.aao-photos { display: grid; grid-template-columns: repeat(auto-fill, minmax(90px, 1fr)); gap: 6px; margin: 6px 0 10px; }
.aao-photos img { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 8px; display: block; }
.aao-quote { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 6px 0; }
.aao-quote input { width: 110px; }
.aao-grid3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.aao-pk { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 4px 10px; }
`;

function injectStyle() {
  if (document.getElementById("aao-style")) return;
  const s = document.createElement("style");
  s.id = "aao-style";
  s.textContent = STYLE;
  document.head.appendChild(s);
}

async function call(adminFetch, method, url, body) {
  const res = await adminFetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || data.message || "Request failed");
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function minutesSummary(a) {
  if (["per_unit", "per_section"].includes(a.pricing_type)) {
    return a.minutes_per_unit == null ? null : `${a.minutes_per_unit} min per ${a.unit_label || "item"}`;
  }
  if (SIZES.some((s) => a[`minutes_${s}`] == null)) return null;
  const m = SIZES.map((s) => a[`minutes_${s}`]);
  return m[0] === m[1] && m[1] === m[2] ? `${m[0]} min` : `${m.join(" / ")} min`;
}

function priceSummary(a) {
  if (a.pricing_type === "by_size") return SIZES.map((s) => `$${Number(a[`price_${s}`])}`).join(" / ");
  return priceLabel(a, "compact");
}

/* =========================== Setup → Add-ons =========================== */

// canPrice: only the owner creates add-ons or changes their prices (the server enforces it).
export function renderAddOnsView(container, { adminFetch, icon, esc = escDefault, banner, canPrice = false }) {
  injectStyle();
  const wrapper = document.createElement("div");
  wrapper.className = "ux-page";
  wrapper.innerHTML = `
    <p class="ux-footnote" style="font-size:14px;">Add-ons show to customers only on the packages you tick, and only once they're switched on.
      An add-on can't be switched on until its minutes are set, because the availability engine needs them to size the time slot.${canPrice ? "" : " Prices are set by the owner."}</p>
    <div data-list class="ux-page"><div class="ux-empty">Loading…</div></div>`;
  container.appendChild(wrapper);
  const listEl = wrapper.querySelector("[data-list]");
  let services = [];
  let addOns = [];

  function sectionsText(a) {
    return (a.sections || []).map((s) => s.label + (s.sizes?.length ? ` (${s.sizes.join(", ")})` : "")).join("\n");
  }
  function parseSections(text, existing) {
    const byLabel = new Map((existing || []).map((s) => [s.label.toLowerCase(), s.key]));
    return String(text || "").split("\n").map((l) => l.trim()).filter(Boolean).map((line) => {
      const m = line.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
      const label = (m ? m[1] : line).trim();
      const sizes = m ? m[2].split(",").map((x) => x.trim().toLowerCase()).filter(Boolean) : null;
      const key = byLabel.get(label.toLowerCase()) || label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
      return sizes?.length ? { key, label, sizes } : { key, label };
    });
  }

  function form(a) {
    const isNew = !a.id;
    const f = document.createElement("form");
    f.className = "ux-form";
    f.hidden = !isNew ? true : false;
    const v = (k) => (a[k] == null ? "" : esc(a[k]));
    const others = addOns.filter((x) => x.key !== a.key);
    f.innerHTML = `
      <label>Name<input name="name" value="${v("name")}" required></label>
      <label>Description (customers see this)<textarea name="description" rows="2">${v("description")}</textarea></label>
      <div class="ux-form-row">
        <label>Side<select name="side"><option value="exterior" ${a.side === "exterior" ? "selected" : ""}>Exterior</option><option value="interior" ${a.side === "interior" ? "selected" : ""}>Interior</option></select></label>
        <label>Pricing<select name="pricing_type">${Object.entries(TYPE_LABELS).map(([k, l]) => `<option value="${k}" ${a.pricing_type === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      </div>
      <div data-show="by_size"><div class="aao-grid3">
        ${SIZES.map((s) => `<label>${s} $<input name="price_${s}" type="number" min="0" step="0.01" value="${v(`price_${s}`)}"></label>`).join("")}</div></div>
      <div data-show="flat per_unit per_section"><div class="ux-form-row">
        <label>Price $<input name="unit_price" type="number" min="0" step="0.01" value="${v("unit_price")}"></label>
        <label data-show="per_unit per_section">Priced per<input name="unit_label" value="${v("unit_label")}" placeholder="spot, light, section"></label>
        <label data-show="per_unit">Max per booking<input name="max_quantity" type="number" min="1" max="50" value="${Number(a.max_quantity) > 0 ? Number(a.max_quantity) : 12}"></label>
      </div></div>
      <div data-show="per_section"><label>Sections, one per line. Add "(oversized)" for sections only on oversized vehicles.
        <textarea name="sections" rows="6">${esc(sectionsText(a))}</textarea></label></div>
      <div data-show="by_size flat quote"><div class="aao-grid3">
        ${SIZES.map((s) => `<label>${s} minutes<input name="minutes_${s}" type="number" min="0" max="600" value="${v(`minutes_${s}`)}"></label>`).join("")}</div></div>
      <div data-show="per_unit per_section"><label>Minutes per item/section<input name="minutes_per_unit" type="number" min="0" max="600" value="${v("minutes_per_unit")}"></label></div>
      <fieldset style="border:1px solid rgba(255,255,255,0.15);border-radius:10px;padding:8px 10px;margin:6px 0;">
        <legend style="font-size:13px;opacity:.8;">Shows on these packages</legend>
        <div class="aao-pk">${services.map((k) => `<label class="ux-check"><input type="checkbox" name="pkg" value="${esc(k)}" ${(a.eligible_services || []).includes(k) ? "checked" : ""}> ${esc(k.replace(":", " L"))}</label>`).join("")}</div>
      </fieldset>
      <label>Needs this add-on first<select name="requires_key"><option value="">— none —</option>${others.map((x) => `<option value="${esc(x.key)}" ${a.requires_key === x.key ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>
      <label class="ux-check"><input type="checkbox" name="starting_price" ${a.starting_price ? "checked" : ""}> Starting price (can go up based on condition)</label>
      <label class="ux-check"><input type="checkbox" name="photos_required" ${a.photos_required ? "checked" : ""}> Customer must upload photos</label>
      <label data-photos>Photos needed<input name="photos_min" type="number" min="1" max="10" value="${Number(a.photos_min) > 0 ? Number(a.photos_min) : 1}"></label>
      <label data-photos>What to photograph (customers see this)<textarea name="photo_prompt" rows="2">${v("photo_prompt")}</textarea></label>
      <label>Display order (lower shows first)<input name="sort_order" type="number" value="${Number(a.sort_order) || 0}"></label>
      <label class="ux-check"><input type="checkbox" name="active" ${a.active ? "checked" : ""}> <strong>On</strong> — customers can book it</label>
      <div class="ux-form-actions"><button type="submit" class="ux-btn ux-btn-primary">${isNew ? "Create add-on" : "Save add-on"}</button></div>`;
    const sync = () => {
      const t = f.elements.pricing_type.value;
      // style.display, not [hidden]: the admin's form CSS sets display on labels and rows.
      f.querySelectorAll("[data-show]").forEach((el) => { el.style.display = el.dataset.show.split(" ").includes(t) ? "" : "none"; });
      f.querySelectorAll("[data-photos]").forEach((el) => { el.style.display = f.elements.photos_required.checked ? "" : "none"; });
    };
    if (!canPrice) for (const k of ["pricing_type", "unit_price", ...SIZES.map((s) => `price_${s}`)]) f.elements[k].disabled = true;
    f.elements.pricing_type.onchange = sync;
    f.elements.photos_required.onchange = sync;
    sync();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const el = f.elements;
      const payload = {
        id: a.id || undefined,
        name: el.name.value,
        description: el.description.value,
        side: el.side.value,
        pricing_type: el.pricing_type.value,
        price_compact: el.price_compact.value, price_midsized: el.price_midsized.value, price_oversized: el.price_oversized.value,
        unit_price: el.unit_price.value,
        unit_label: el.unit_label.value,
        max_quantity: el.max_quantity.value,
        sections: parseSections(el.sections.value, a.sections),
        minutes_compact: el.minutes_compact.value, minutes_midsized: el.minutes_midsized.value, minutes_oversized: el.minutes_oversized.value,
        minutes_per_unit: el.minutes_per_unit.value,
        eligible_services: [...f.querySelectorAll('input[name="pkg"]:checked')].map((x) => x.value),
        requires_key: el.requires_key.value || null,
        starting_price: el.starting_price.checked,
        photos_required: el.photos_required.checked,
        photos_min: el.photos_min.value,
        photo_prompt: el.photo_prompt.value,
        sort_order: el.sort_order.value,
        active: el.active.checked
      };
      try {
        await call(adminFetch, "POST", "/api/admin-add-ons", { add_on: payload });
        banner(isNew ? "Add-on created." : "Add-on saved.", "success");
        load();
      } catch (err) { banner(err.message, "error"); }
    };
    return f;
  }

  function row(a) {
    const mins = minutesSummary(a);
    const el = document.createElement("div");
    el.className = "ux-entry";
    el.innerHTML = `
      <button type="button" class="ux-entry-head" data-toggle>
        <span class="ux-entry-main"><span>${esc(a.name)}${a.active ? "" : '<span class="aao-tag off">Off</span>'}${a.pricing_type === "quote" ? '<span class="aao-tag quote">Quote</span>' : ""}</span>
          <small>${esc(priceSummary(a))} · ${mins ? esc(mins) : "<span style=\"color:#ffc65c\">minutes not set</span>"} · ${(a.eligible_services || []).length} package${(a.eligible_services || []).length === 1 ? "" : "s"}${a.photos_required ? ` · ${a.photos_min} photo${a.photos_min === 1 ? "" : "s"} required` : ""}</small></span>
        <span></span>
        <span class="ux-chev">${icon("chevronDown", 16)}</span>
      </button>`;
    const f = form(a);
    el.appendChild(f);
    el.querySelector("[data-toggle]").onclick = () => { f.hidden = !f.hidden; el.classList.toggle("open", !f.hidden); };
    return el;
  }

  async function load() {
    try {
      const data = await call(adminFetch, "GET", "/api/admin-add-ons");
      addOns = data.add_ons || [];
      services = data.services || [];
      listEl.innerHTML = "";
      for (const [side, title] of [["exterior", "Exterior"], ["interior", "Interior"]]) {
        const items = addOns.filter((a) => a.side === side);
        if (!items.length) continue;
        const h = document.createElement("div");
        h.className = "ux-section-title";
        h.style.cssText = "font-weight:700;margin:10px 0 4px;";
        h.textContent = title;
        listEl.appendChild(h);
        items.forEach((a) => listEl.appendChild(row(a)));
      }
      if (!canPrice) return;
      const add = document.createElement("details");
      add.className = "ux-more";
      add.innerHTML = "<summary>New add-on</summary>";
      add.appendChild(form({ side: "exterior", pricing_type: "by_size", eligible_services: [], active: false, sections: [] }));
      listEl.appendChild(add);
    } catch (err) {
      listEl.innerHTML = `<div class="ux-empty">${esc(err.message)}</div>`;
    }
  }
  load();
}

/* ============== add-on checklist (Book a customer / booking card) ============== */

/**
 * mount: element. catalog: add-ons (inactive included; marked "Off").
 * Returns { setService, setSelections, selections, result, render }.
 */
export function createAdminAddOnPicker(mount, { catalog = [], esc = escDefault, onChange = () => {} } = {}) {
  injectStyle();
  let service = null;
  let picks = [];
  const openSides = new Set(); // groups start closed
  const pick = (k) => picks.find((p) => p.key === k);
  const list = () => (service ? eligibleAddOns(catalog, service.category, service.level, { includeInactive: true }) : []);
  const result = () => service
    ? computeAddOns(catalog, { category: service.category, level: service.level, vehicleSize: service.vehicleSize, selections: picks }, { allowInactive: true })
    : computeAddOns([], { selections: [] });

  function render() {
    const items = list();
    if (!service || !items.length) {
      mount.innerHTML = service ? `<p class="admin-book-muted" style="margin:6px 0 0;">No add-ons for this package.</p>` : "";
      return;
    }
    const r = result();
    const rowHtml = (a) => {
      const p = pick(a.key);
      const locked = !p && a.requires_key && !pick(a.requires_key);
      let sub = "";
      if (p && a.pricing_type === "per_section") {
        const on = new Set(p.sections || []);
        sub = `<div class="aao-sub">${sectionsFor(a, service.vehicleSize).map((s) => `<button type="button" class="aao-chip" data-sec="${esc(a.key)}" data-k="${esc(s.key)}" aria-pressed="${on.has(s.key)}">${esc(s.label)}</button>`).join("")}</div>`;
      } else if (p && a.pricing_type === "per_unit") {
        sub = `<div class="aao-sub"><button type="button" class="aao-qty" data-qty="${esc(a.key)}" data-d="-1">−</button><strong>${p.quantity || 1}</strong><button type="button" class="aao-qty" data-qty="${esc(a.key)}" data-d="1">+</button> ${esc(a.unit_label || "item")}s</div>`;
      }
      return `<div class="aao-row${p ? " on" : ""}">
        <label class="aao-head"><input type="checkbox" data-tog="${esc(a.key)}" ${p ? "checked" : ""} ${locked ? "disabled" : ""}>
          <span class="aao-name">${esc(a.name)}${a.active ? "" : '<span class="aao-tag off">Off</span>'}${locked ? `<small>Needs ${esc(catalog.find((x) => x.key === a.requires_key)?.name || "another add-on")} first</small>` : ""}</span>
          <span class="aao-price">${esc(priceLabel(a, service.vehicleSize))}</span></label>${sub}</div>`;
    };
    const groups = [["exterior", "Exterior add-ons"], ["interior", "Interior add-ons"]]
      .map(([side, title]) => [side, title, items.filter((a) => a.side === side)])
      .filter(([, , list]) => list.length);
    mount.innerHTML = `<div class="aao-pick">${groups.map(([side, title, list]) => {
      const open = openSides.has(side);
      const picked = r.lines.filter((l) => list.some((a) => a.key === l.add_on_key));
      const sum = picked.length
        ? `${picked.length} added · ${money(picked.reduce((s, l) => s + (l.price == null ? 0 : Number(l.price)), 0))}${picked.some((l) => l.price == null) ? " + quote" : ""}`
        : `${list.length} available`;
      return `<button type="button" class="aao-group${open ? " open" : ""}" data-side="${side}" aria-expanded="${open}"><span class="t">${title}</span><span class="s">${esc(sum)}</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 9l7 7 7-7"/></svg></button>
        ${open ? list.map(rowHtml).join("") : ""}`;
    }).join("")}</div>
    ${r.lines.length ? `<div class="aao-total">Add-ons: <strong>${money(r.total)}</strong>${r.quotePending ? " + quote" : ""} · +${r.minutes} min${r.ok ? "" : ` · <span style="color:#ffc65c">${esc(r.errors[0])}</span>`}</div>` : ""}`;
  }

  mount.addEventListener("change", (e) => {
    const k = e.target?.dataset?.tog;
    if (!k) return;
    const a = catalog.find((x) => x.key === k);
    if (e.target.checked) {
      const p = { key: k };
      if (a.pricing_type === "per_unit") p.quantity = 1;
      if (a.pricing_type === "per_section") p.sections = [];
      picks.push(p);
    } else {
      picks = dropDependents(catalog, picks.filter((p) => p.key !== k));
    }
    render();
    onChange(result());
  });
  mount.addEventListener("click", (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.side) {
      openSides.has(t.dataset.side) ? openSides.delete(t.dataset.side) : openSides.add(t.dataset.side);
      e.preventDefault();
      return render();
    }
    if (t.dataset.sec) {
      const p = pick(t.dataset.sec);
      const set = new Set(p.sections || []);
      set.has(t.dataset.k) ? set.delete(t.dataset.k) : set.add(t.dataset.k);
      p.sections = [...set];
    } else if (t.dataset.qty) {
      const p = pick(t.dataset.qty);
      const a = catalog.find((x) => x.key === t.dataset.qty);
      p.quantity = Math.min(Math.max((p.quantity || 1) + Number(t.dataset.d), 1), Number(a.max_quantity || 12));
    } else return;
    e.preventDefault();
    render();
    onChange(result());
  });

  return {
    setService(next) {
      service = next && next.category ? next : null;
      const ok = new Set(list().map((a) => a.key));
      picks = dropDependents(catalog, picks.filter((p) => ok.has(p.key)));
      render();
      onChange(result());
    },
    setSelections(sel) { picks = (sel || []).map((p) => ({ ...p })); render(); onChange(result()); },
    selections: () => picks.map((p) => ({ ...p })),
    result,
    render
  };
}

/* =================== booking card: add-ons & customer photos =================== */

/** Returns a <div> that loads the booking's add-ons and photos the first time it is opened. */
export function buildBookingAddOnsPanel(b, { adminFetch, esc = escDefault, banner, confirm, onSaved = () => {} }) {
  injectStyle();
  const wrap = document.createElement("div");
  wrap.style.cssText = "margin-top:8px;";
  wrap.innerHTML = `<div data-body>Loading…</div>`;
  const body = wrap.querySelector("[data-body]");
  let loaded = false;

  async function load() {
    loaded = true;
    body.textContent = "Loading…";
    try {
      const d = await call(adminFetch, "GET", `/api/admin-booking-add-ons?booking_id=${encodeURIComponent(b.id)}`);
      const sectionsByKey = new Map((d.available || []).map((a) => [a.key, a.sections || []]));
      const lines = d.add_ons || [];
      const quotes = lines.filter((l) => l.pricing_type === "quote");
      const photosByKey = {};
      for (const p of d.photos || []) (photosByKey[p.add_on_key] ||= []).push(p);
      const nameOf = (k) => k === "paint_correction_quote" ? "Paint correction quote" : (lines.find((l) => l.add_on_key === k)?.name || (d.available || []).find((a) => a.key === k)?.name || k);

      body.innerHTML = `
        ${lines.length ? `<ul style="margin:0 0 8px;padding-left:18px;">${lines.map((l) => `<li>${esc(describeLine(l, sectionsByKey.get(l.add_on_key)))} — ${l.price == null ? '<span style="color:#ffc65c">needs quote</span>' : esc(money(l.price)) + (l.starting_price ? " (starting price)" : "")}${l.minutes ? ` · ${l.minutes} min` : ""}</li>`).join("")}</ul>` : `<div style="opacity:.7;margin-bottom:8px;">No add-ons.</div>`}
        ${quotes.length && !d.booking.locked ? `<div style="font-weight:600;margin-top:6px;">Quotes</div>${quotes.map((q) => `
          <div class="aao-quote" data-q="${esc(q.add_on_key)}"><span style="min-width:120px;">${esc(q.name)}</span>
            <input type="number" min="0" step="0.01" placeholder="Price" value="${q.price == null ? "" : esc(q.price)}">
            <input type="text" placeholder="Note (optional)" value="${esc(q.quote_note || "")}" style="flex:1;min-width:120px;">
            <button type="button" class="moon-tab" data-q-save>${q.price == null ? "Set price" : "Update"}</button></div>`).join("")}` : ""}
        ${Object.keys(photosByKey).length ? Object.entries(photosByKey).map(([k, list]) => `
          <div style="font-weight:600;margin-top:6px;">Customer photos · ${esc(nameOf(k))} (${list.length})</div>
          <div class="aao-photos">${list.map((p) => `<a href="${esc(p.url)}" target="_blank" rel="noopener"><img src="${esc(p.url)}" loading="lazy" alt=""></a>`).join("")}</div>`).join("") : ""}
        ${!d.booking.locked && (d.available || []).length ? `<details class="ux-more" style="margin-top:6px;"><summary>Change add-ons</summary><div data-pick></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;"><button type="button" class="moon-tab" data-save>Save add-ons</button></div>
          <p style="font-size:12px;opacity:.7;margin:6px 0 0;">Saving re-prices the booking and moves the end time by the add-on minutes. Longer jobs are checked against the schedule first.</p></details>` : ""}`;

      body.querySelectorAll("[data-q-save]").forEach((btn) => {
        btn.onclick = async () => {
          const rowEl = btn.closest("[data-q]");
          const [priceEl, noteEl] = rowEl.querySelectorAll("input");
          try {
            const r = await call(adminFetch, "POST", "/api/admin-booking-add-ons", { action: "quote", booking_id: b.id, add_on_key: rowEl.dataset.q, price: priceEl.value, note: noteEl.value });
            banner(r.warning || `Quote saved. New total ${money(r.total_price)}.`, r.warning ? "error" : "success");
            onSaved(r);
            load();
          } catch (err) { banner(err.message, "error"); }
        };
      });

      const mount = body.querySelector("[data-pick]");
      if (mount) {
        const picker = createAdminAddOnPicker(mount, { catalog: d.available, esc });
        picker.setService({ category: d.booking.category, level: d.booking.level, vehicleSize: d.booking.vehicle_size });
        picker.setSelections(lines.map((l) => ({ key: l.add_on_key, quantity: l.quantity, sections: l.sections })));
        body.querySelector("[data-save]").onclick = async () => {
          const r = picker.result();
          if (!r.ok) return banner(r.errors[0], "error");
          const send = async (force) => call(adminFetch, "POST", "/api/admin-booking-add-ons", { action: "set", booking_id: b.id, add_ons: picker.selections(), force });
          try {
            let out;
            try {
              out = await send(false);
            } catch (err) {
              if (err.status !== 409 || !err.data?.conflict) throw err;
              const go = await confirm(`${err.message} Save anyway?`, { okLabel: "Save anyway", danger: true });
              if (!go) return;
              out = await send(true);
            }
            banner(out.warning || `Add-ons saved. New total ${money(out.total_price)}.`, out.warning ? "error" : "success");
            onSaved(out);
            load();
          } catch (err) { banner(err.message, "error"); }
        };
      }
    } catch (err) {
      body.innerHTML = `<span style="color:#ff8a8a;">${esc(err.message)}</span>`;
    }
  }

  wrap.load = () => { if (!loaded) load(); };
  wrap.addEventListener("click", (ev) => ev.stopPropagation());
  return wrap;
}
