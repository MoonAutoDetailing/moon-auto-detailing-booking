// Add-on picker for the booking page (index.html, step 3 "Service Selection").
// Draws the add-ons that fit the chosen package, carpet/seat sections, quantities, the
// photos some add-ons need, the starting-price notice and the Level 2 upgrade nudge.
// Prices and time come from /lib/addOns.js — the same code the server checks them with.

import {
  computeAddOns, eligibleAddOns, sectionsFor, dropDependents, upgradeSavings, priceLabel,
  QUOTE_SERVICE_CATEGORY, QUOTE_SERVICE_PHOTOS_MIN, QUOTE_SERVICE_PHOTO_KEY, serviceKey
} from "/lib/addOns.js";

const money = (n) => `$${Number(n).toFixed(Number(n) % 1 ? 2 : 0)}`;
const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const STARTING_NOTICE =
  "Prices marked “starting at” and quote items are minimums. The final price depends on your vehicle’s condition. " +
  "We review your photos before your appointment and will let you know ahead of time if the price changes.";

const PAINT_QUOTE_PROMPT =
  "Turn your flash on (or shine a flashlight on the paint) and take photos of the areas you want corrected. " +
  "The light shows the swirls and scratches so we know what to look for at the quote visit.";

// Line sketches of what to photograph, drawn like the crew app's guided shots.
const SK = (body) => `<svg viewBox="0 0 160 120" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M3 14V3h11M146 3h11v11M157 106v11h-11M14 117H3v-11" stroke-width="1.4" opacity=".5"/>${body}</svg>`;
const SKETCHES = {
  // close-up of a stain on seat fabric with a coin for scale
  spot: SK(`<path d="M22 100 C30 40 50 22 80 20 C110 22 130 40 138 100" opacity=".55"/><path d="M40 100 C46 58 60 42 80 40 C100 42 114 58 120 100" stroke-width="1.2" opacity=".4"/>
    <path d="M66 62 C58 58 56 70 62 76 C66 82 78 84 86 78 C96 72 94 60 86 58 C80 54 72 66 66 62 Z" fill="currentColor" fill-opacity=".25"/>
    <circle cx="112" cy="84" r="9"/><circle cx="112" cy="84" r="5" stroke-width="1" opacity=".6"/>`),
  // wide shot of a back seat with hair strands
  pet: SK(`<path d="M18 96 L30 44 C32 38 36 36 42 36 L118 36 C124 36 128 38 130 44 L142 96 Z"/><path d="M26 76 L134 76" opacity=".6"/><path d="M80 36 L80 76" stroke-width="1.4" opacity=".5"/>
    <path d="M44 56 q6 -4 10 2 M60 64 q5 3 9 -2 M96 52 q4 5 9 1 M110 66 q-4 -5 -9 -1 M52 86 q6 3 10 -1 M98 88 q5 -4 9 1" stroke-width="1.2"/>`),
  // close-up of a scratch on a door panel, with a wider second frame
  scratch: SK(`<path d="M14 30 C50 22 110 22 146 30 L146 100 C110 106 50 106 14 100 Z" opacity=".6"/><path d="M14 62 C60 56 100 56 146 62" stroke-width="1.2" opacity=".45"/>
    <path d="M48 74 L104 48" stroke-width="2.6"/><path d="M58 76 L92 60" stroke-width="1.2" opacity=".7"/>`),
  // mold spots on carpet near a seat rail
  mold: SK(`<path d="M10 92 L150 92" opacity=".5"/><path d="M30 92 L46 50 L114 50 L130 92" opacity=".6"/>
    <circle cx="60" cy="76" r="5" fill="currentColor" fill-opacity=".3"/><circle cx="72" cy="82" r="3" fill="currentColor" fill-opacity=".3"/><circle cx="96" cy="74" r="6" fill="currentColor" fill-opacity=".3"/><circle cx="84" cy="68" r="2.5" fill="currentColor" fill-opacity=".3"/>`),
  // panel lit by a flashlight: circular swirl marks inside the light
  flash: SK(`<path d="M10 34 C50 26 110 26 150 34 L150 100 L10 100 Z" opacity=".55"/>
    <circle cx="80" cy="66" r="26" stroke-width="1.2" opacity=".7"/><circle cx="80" cy="66" r="18" stroke-width="1" opacity=".5"/><circle cx="80" cy="66" r="10" stroke-width="1" opacity=".5"/>
    <path d="M128 14 L104 40 M136 22 L112 46" stroke-width="1.4"/><path d="M122 8 L146 30" stroke-width="2.4"/>`)
};
const SKETCH_FOR = { spot_removal: "spot", pet_hair: "pet", scratch_removal: "scratch", mold_removal: "mold", [QUOTE_SERVICE_PHOTO_KEY]: "flash" };

const STYLE = `
.ao { margin-top: 18px; text-align: left; }
.ao h4 { margin: 0 0 4px; font-size: 16px; text-align: center; }
.ao .ao-sub { margin: 0 0 12px; font-size: 13px; color: #666; text-align: center; }
.ao-group { display: flex; align-items: center; gap: 10px; width: 100%; margin: 10px 0 6px; padding: 13px 14px; border-radius: 12px; border: 1px solid #d1d5db; background: #fff; font: inherit; color: inherit; text-align: left; cursor: pointer; }
.ao-group.is-open { border-color: #7fb8e6; }
.ao-group .ao-gt { flex: 1; font-size: 15px; font-weight: 600; }
.ao-group .ao-gs { font-size: 13px; color: #5b8fbf; font-weight: 600; }
.ao-group .ao-chev { flex: none; transition: transform .15s; color: #6b7280; }
.ao-group.is-open .ao-chev { transform: rotate(180deg); }
.ao-group-body { padding-left: 4px; }
.ao-item { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; margin-bottom: 8px; overflow: hidden; }
.ao-item.is-on { border-color: #7fb8e6; box-shadow: 0 0 0 1px #7fb8e6 inset; }
.ao-item.is-locked { opacity: .55; }
.ao-head { display: flex; align-items: center; gap: 12px; width: 100%; padding: 12px 14px; background: none; border: 0; font: inherit; color: inherit; text-align: left; cursor: pointer; }
.ao-check { flex: none; width: 22px; height: 22px; border-radius: 6px; border: 2px solid #9ca3af; display: flex; align-items: center; justify-content: center; color: #fff; font-size: 14px; line-height: 1; }
.ao-item.is-on .ao-check { background: #7fb8e6; border-color: #7fb8e6; }
.ao-name { flex: 1; min-width: 0; }
.ao-name strong { display: block; font-size: 15px; }
.ao-name small { display: block; color: #666; font-size: 12.5px; line-height: 1.35; margin-top: 2px; }
.ao-price { flex: none; max-width: 38%; font-weight: 600; font-size: 14px; text-align: right; line-height: 1.3; }
.ao-body { padding: 0 14px 14px 48px; }
.ao-note { font-size: 12.5px; color: #92400e; background: #fef3c7; border-radius: 8px; padding: 8px 10px; margin-top: 8px; }
.ao-car { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; max-width: 320px; padding: 10px; border: 2px solid #d1d5db; border-radius: 40px 40px 18px 18px; }
.ao-car .ao-row-label { grid-column: 1 / -1; font-size: 11px; color: #6b7280; text-align: center; margin-top: 2px; }
.ao-chip { padding: 9px 6px; border-radius: 9px; border: 1px solid #d1d5db; background: #f9fafb; font: inherit; font-size: 13px; cursor: pointer; }
.ao-chip[aria-pressed="true"] { background: #7fb8e6; border-color: #7fb8e6; color: #fff; font-weight: 600; }
.ao-chip.wide { grid-column: 1 / -1; }
.ao-line { font-size: 13px; color: #374151; margin-top: 8px; }
.ao-step { display: inline-flex; align-items: center; gap: 10px; }
.ao-step button { width: 36px; height: 36px; border-radius: 50%; border: 1px solid #d1d5db; background: #fff; font-size: 18px; cursor: pointer; }
.ao-step span { min-width: 22px; text-align: center; font-weight: 600; }
.ao-photos { margin-top: 10px; }
.ao-photos p { margin: 0 0 8px; font-size: 13px; color: #374151; }
.ao-shots { display: flex; flex-wrap: wrap; gap: 8px; }
.ao-shot { position: relative; width: 104px; aspect-ratio: 4 / 3; border-radius: 9px; overflow: hidden; background: #0f1620; color: #fff; border: 0; padding: 0; cursor: pointer; }
.ao-shot svg, .ao-shot img { width: 100%; height: 100%; display: block; object-fit: cover; }
.ao-shot .lbl { position: absolute; left: 0; right: 0; bottom: 0; font-size: 11px; padding: 3px; background: rgba(0,0,0,.55); text-align: center; }
.ao-shot .x { position: absolute; top: 4px; right: 4px; width: 22px; height: 22px; border-radius: 50%; background: rgba(0,0,0,.7); color: #fff; font-size: 13px; line-height: 22px; text-align: center; }
.ao-shot.busy { opacity: .6; pointer-events: none; }
.ao-shot.add { background: #f3f4f6; color: #374151; border: 1px dashed #9ca3af; font-size: 13px; }
.ao-summary { margin-top: 12px; padding: 12px 14px; border-radius: 12px; background: #f0f8ff; border: 1px solid rgba(127,184,230,.45); font-size: 14px; }
.ao-summary .ao-tot { display: flex; justify-content: space-between; font-weight: 600; }
.ao-summary small { display: block; color: #555; margin-top: 6px; line-height: 1.4; }
.ao-upgrade { margin-top: 10px; padding: 10px 12px; border-radius: 10px; background: #ecfdf5; border: 1px solid #6ee7b7; font-size: 13.5px; }
.ao-upgrade button { margin-top: 6px; background: #10b981; color: #fff; border: 0; border-radius: 999px; padding: 7px 14px; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
.ao-err { color: #b00020; font-size: 13px; margin-top: 8px; text-align: center; }
`;

async function compressImage(file) {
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
  return { blob: file, type: file.type || "image/jpeg" };
}

async function putToSignedUrl(url, blob, type) {
  let res = await fetch(url, { method: "PUT", headers: { "Content-Type": type, "x-upsert": "false" }, body: blob });
  if (!res.ok) {
    const form = new FormData();
    form.append("cacheControl", "3600");
    form.append("", blob);
    res = await fetch(url, { method: "PUT", headers: { "x-upsert": "false" }, body: form });
  }
  if (!res.ok) throw new Error("Upload failed (" + res.status + ")");
}

/**
 * mount: element to draw into. onChange(state): called after every change.
 * onUpgrade(): optional, called when the customer taps the Level 2 upgrade button.
 */
export function createAddOnPicker({ mount, onChange = () => {}, onUpgrade = null, log = () => {} }) {
  if (!document.getElementById("ao-style")) {
    const style = document.createElement("style");
    style.id = "ao-style";
    style.textContent = STYLE;
    document.head.appendChild(style);
  }
  const draftId = crypto.randomUUID();
  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = "image/*";
  fileInput.hidden = true;
  document.body.appendChild(fileInput);

  let catalog = [];
  let service = null; // { category, level, vehicleSize, upgradeDifference }
  let picks = [];     // [{ key, quantity?, sections? }]
  let photos = [];    // [{ key, path, preview }]
  let uploading = 0;
  let photoTargetKey = null;
  let error = "";
  const openGroups = new Set(); // add-on groups start closed; the customer opens them

  const isQuoteVisit = () => service?.category === QUOTE_SERVICE_CATEGORY;
  const visible = () => (service ? eligibleAddOns(catalog, service.category, service.level) : []);
  const pick = (key) => picks.find((p) => p.key === key);

  function result() {
    if (!service) return computeAddOns([], { selections: [] });
    return computeAddOns(catalog, { category: service.category, level: service.level, vehicleSize: service.vehicleSize, selections: picks });
  }

  /** Add-ons this package's Level 2 already includes: eligible on level 1 but not on level 2. */
  function includedInLevel2() {
    if (!service || Number(service.level) !== 1) return [];
    const l2 = serviceKey(service.category, 2);
    return visible().filter((a) => !(a.eligible_services || []).includes(l2)).map((a) => a.key);
  }

  function photoRequirements() {
    const reqs = isQuoteVisit()
      ? [{ key: QUOTE_SERVICE_PHOTO_KEY, name: "Paint correction quote", min: QUOTE_SERVICE_PHOTOS_MIN, prompt: PAINT_QUOTE_PROMPT }]
      : result().photoRequirements;
    return reqs;
  }

  function state() {
    const r = result();
    const keys = new Set(photoRequirements().map((p) => p.key));
    return {
      selections: picks.map((p) => ({ ...p })),
      lines: r.lines,
      total: r.total,
      minutes: r.minutes,
      quotePending: r.quotePending,
      hasStartingPrice: r.lines.some((l) => l.starting_price || l.price == null),
      photo_draft_id: draftId,
      photos: photos.filter((p) => keys.has(p.key)).map((p) => ({ key: p.key, path: p.path })),
      uploading
    };
  }

  function changed() {
    error = "";
    render();
    onChange(state());
  }

  function toggle(key) {
    const a = catalog.find((x) => x.key === key);
    if (!a) return;
    if (pick(key)) {
      picks = dropDependents(catalog, picks.filter((p) => p.key !== key));
    } else {
      if (a.requires_key && !pick(a.requires_key)) return;
      const p = { key };
      if (a.pricing_type === "per_unit") p.quantity = 1;
      if (a.pricing_type === "per_section") p.sections = [];
      picks.push(p);
    }
    changed();
  }

  async function addPhoto(key, file) {
    uploading++;
    const tempId = crypto.randomUUID();
    photos.push({ key, path: null, preview: URL.createObjectURL(file), tempId });
    render();
    try {
      const { blob, type } = await compressImage(file);
      const res = await fetch("/api/booking-request-photo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draft_id: draftId, content_type: type })
      });
      const signed = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(signed.error || "Upload failed");
      await putToSignedUrl(signed.upload_url, blob, type);
      const p = photos.find((x) => x.tempId === tempId);
      if (p) p.path = signed.path;
    } catch (err) {
      photos = photos.filter((x) => x.tempId !== tempId);
      error = "Photo didn’t upload: " + (err?.message || "please try again");
      log("ADD_ON_PHOTO_UPLOAD_FAILED", { key, message: err?.message });
    } finally {
      uploading--;
      render();
      onChange(state());
    }
  }

  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    const key = photoTargetKey;
    fileInput.value = "";
    if (file && key) addPhoto(key, file);
  });

  function photoBlock(req) {
    const mine = photos.filter((p) => p.key === req.key);
    const sketch = SKETCHES[SKETCH_FOR[req.key]] || SKETCHES.spot;
    const needed = Math.max(req.min - mine.length, 0);
    const shots = mine.map((p) => `
      <div class="ao-shot${p.path ? "" : " busy"}"><img src="${esc(p.preview)}" alt="Your photo">
        ${p.path ? `<button type="button" class="x" data-ao-rm="${esc(p.tempId)}" aria-label="Remove photo">✕</button>` : `<span class="lbl">Uploading…</span>`}</div>`).join("");
    const guides = Array.from({ length: needed }, (_, i) => `
      <button type="button" class="ao-shot" data-ao-photo="${esc(req.key)}" aria-label="Add photo">${sketch}<span class="lbl">Tap to add photo${req.min > 1 ? ` ${mine.length + i + 1}` : ""}</span></button>`).join("");
    const more = needed === 0 && mine.length < 8
      ? `<button type="button" class="ao-shot add" data-ao-photo="${esc(req.key)}">+ Add another</button>` : "";
    return `<div class="ao-photos">
      <p><strong>${req.min} photo${req.min === 1 ? "" : "s"} required.</strong> ${esc(req.prompt || "")}</p>
      <div class="ao-shots">${shots}${guides}${more}</div></div>`;
  }

  function sectionBlock(a, p) {
    const list = sectionsFor(a, service.vehicleSize);
    const on = new Set(p.sections || []);
    const chip = (s, wide = false) => `<button type="button" class="ao-chip${wide ? " wide" : ""}" aria-pressed="${on.has(s.key)}" data-ao-sec="${esc(a.key)}" data-sec="${esc(s.key)}">${esc(s.label)}</button>`;
    const rows = [
      ["front_driver", "front_passenger"], ["rear_driver", "rear_passenger"], ["third_left", "third_right"]
    ].map((pair) => pair.map((k) => list.find((s) => s.key === k)).filter(Boolean));
    const known = new Set(rows.flat().map((s) => s.key));
    const extra = list.filter((s) => !known.has(s.key));
    const count = on.size;
    return `<div class="ao-car" role="group" aria-label="Pick sections">
        <span class="ao-row-label">Front of vehicle</span>
        ${rows.map((r) => r.map((s) => chip(s, r.length === 1)).join("")).join("")}
        ${extra.map((s) => chip(s, true)).join("")}
      </div>
      <div class="ao-line">${count ? `${count} section${count === 1 ? "" : "s"} × ${money(a.unit_price)} = <strong>${money(count * a.unit_price)}</strong>` : "Tap each section you want done."}</div>`;
  }

  function stepperBlock(a, p) {
    const q = p.quantity || 1;
    return `<div class="ao-line"><span class="ao-step">
      <button type="button" data-ao-qty="${esc(a.key)}" data-d="-1" aria-label="Fewer">−</button>
      <span>${q}</span>
      <button type="button" data-ao-qty="${esc(a.key)}" data-d="1" aria-label="More">+</button></span>
      &nbsp;${esc(a.unit_label || "item")}${q === 1 ? "" : "s"} × ${money(a.unit_price)} = <strong>${money(q * a.unit_price)}</strong></div>`;
  }

  function itemBlock(a) {
    const p = pick(a.key);
    const locked = !p && a.requires_key && !pick(a.requires_key);
    const req = a.requires_key ? catalog.find((x) => x.key === a.requires_key) : null;
    let body = "";
    if (p) {
      if (a.pricing_type === "per_section") body += sectionBlock(a, p);
      if (a.pricing_type === "per_unit") body += stepperBlock(a, p);
      if (a.pricing_type === "quote") body += `<div class="ao-note">Priced by quote. We’ll review your request${a.photos_required ? " and photos" : ""} and send you a price before your appointment.</div>`;
      else if (a.starting_price) body += `<div class="ao-note">Starting price. It can go up depending on condition. We’ll confirm from your photos before your appointment.</div>`;
      const r = photoRequirements().find((x) => x.key === a.key);
      if (r) body += photoBlock(r);
    }
    return `<div class="ao-item${p ? " is-on" : ""}${locked ? " is-locked" : ""}">
      <button type="button" class="ao-head" data-ao-toggle="${esc(a.key)}" aria-pressed="${!!p}" ${locked ? "aria-disabled=\"true\"" : ""}>
        <span class="ao-check">${p ? "✓" : ""}</span>
        <span class="ao-name"><strong>${esc(a.name)}</strong><small>${esc(locked ? `Add ${req ? req.name.toLowerCase() : "the required add-on"} first. ${a.description || ""}` : a.description || "")}</small></span>
        <span class="ao-price">${esc(priceLabel(a, service.vehicleSize))}</span>
      </button>
      ${body ? `<div class="ao-body">${body}</div>` : ""}
    </div>`;
  }

  function render() {
    if (!service || service.disabled) { mount.hidden = true; mount.innerHTML = ""; return; }
    if (isQuoteVisit()) {
      mount.hidden = false;
      const req = photoRequirements()[0];
      mount.innerHTML = `<div class="ao">
        <h4>Photos of your paint</h4>
        <p class="ao-sub">This free visit is for a custom paint correction quote. Only the travel fee applies.</p>
        ${photoBlock(req)}
        ${error ? `<div class="ao-err">${esc(error)}</div>` : ""}</div>`;
      return;
    }
    const list = visible();
    if (!list.length) { mount.hidden = true; mount.innerHTML = ""; return; }
    mount.hidden = false;
    const r = result();
    const groups = [["exterior", "Exterior add-ons"], ["interior", "Interior add-ons"]]
      .map(([side, title]) => [side, title, list.filter((a) => a.side === side)])
      .filter(([, , items]) => items.length);
    const groupBlock = ([side, title, items]) => {
      const open = openGroups.has(side);
      const picked = r.lines.filter((l) => items.some((a) => a.key === l.add_on_key));
      const sub = picked.length
        ? `${picked.length} added · ${money(picked.reduce((s, l) => s + (l.price == null ? 0 : Number(l.price)), 0))}${picked.some((l) => l.price == null) ? " + quote" : ""}`
        : `${items.length} available`;
      return `<button type="button" class="ao-group${open ? " is-open" : ""}" data-ao-group="${side}" aria-expanded="${open}">
          <span class="ao-gt">${title}</span><span class="ao-gs">${esc(sub)}</span>
          <svg class="ao-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 9l7 7 7-7"/></svg>
        </button>${open ? `<div class="ao-group-body">${items.map(itemBlock).join("")}</div>` : ""}`;
    };
    const savings = upgradeSavings({
      lines: r.lines, level: service.level, upgradePriceDifference: service.upgradeDifference, includedInLevel2Keys: includedInLevel2()
    });
    const summary = r.lines.length ? `<div class="ao-summary">
        <div class="ao-tot"><span>Add-ons</span><span>${money(r.total)}${r.quotePending ? " + quote" : ""}</span></div>
        ${r.minutes ? `<small>Adds about ${r.minutes} minutes to your appointment.</small>` : ""}
        ${state().hasStartingPrice ? `<small>${esc(STARTING_NOTICE)}</small>` : ""}
        ${savings ? `<div class="ao-upgrade">Upgrading to Level 2 includes these for <strong>${money(savings)} less</strong> than adding them one by one.
          ${onUpgrade ? `<br><button type="button" data-ao-upgrade>Switch to Level 2</button>` : ""}</div>` : ""}
      </div>` : "";
    mount.innerHTML = `<div class="ao">
      <h4>Add-ons <span style="font-weight:400;color:#666;">(optional)</span></h4>
      <p class="ao-sub">Prices are for a ${esc(service.vehicleSize)} vehicle.</p>
      ${groups.map(groupBlock).join("")}
      ${summary}
      ${error ? `<div class="ao-err">${esc(error)}</div>` : ""}
    </div>`;
  }

  mount.addEventListener("click", (e) => {
    const t = e.target.closest("button");
    if (!t || !mount.contains(t)) return;
    if (t.dataset.aoGroup) {
      openGroups.has(t.dataset.aoGroup) ? openGroups.delete(t.dataset.aoGroup) : openGroups.add(t.dataset.aoGroup);
      return render();
    }
    if (t.dataset.aoToggle) return toggle(t.dataset.aoToggle);
    if (t.dataset.aoSec) {
      const p = pick(t.dataset.aoSec);
      if (!p) return;
      const set = new Set(p.sections || []);
      set.has(t.dataset.sec) ? set.delete(t.dataset.sec) : set.add(t.dataset.sec);
      p.sections = [...set];
      return changed();
    }
    if (t.dataset.aoQty) {
      const p = pick(t.dataset.aoQty);
      const a = catalog.find((x) => x.key === t.dataset.aoQty);
      if (!p || !a) return;
      p.quantity = Math.min(Math.max((p.quantity || 1) + Number(t.dataset.d), 1), Number(a.max_quantity || 12));
      return changed();
    }
    if (t.dataset.aoPhoto) {
      photoTargetKey = t.dataset.aoPhoto;
      fileInput.click();
      return;
    }
    if (t.dataset.aoRm) {
      photos = photos.filter((p) => p.tempId !== t.dataset.aoRm);
      return changed();
    }
    if (t.hasAttribute("data-ao-upgrade") && onUpgrade) onUpgrade();
  });

  return {
    setCatalog(list) {
      catalog = Array.isArray(list) ? list : [];
      if (service) {
        const ok = new Set(visible().map((a) => a.key));
        picks = dropDependents(catalog, picks.filter((p) => ok.has(p.key)));
      }
      render();
      onChange(state());
    },
    /** service: { category, level, vehicleSize, upgradeDifference, disabled } or null. */
    setService(next) {
      service = next && next.category ? next : null;
      const ok = new Set(visible().map((a) => a.key));
      picks = dropDependents(catalog, picks.filter((p) => ok.has(p.key)));
      // Section picks that don't exist on a new vehicle size are dropped by pricing.
      render();
      onChange(state());
    },
    state,
    minutes: () => (service && !service.disabled ? result().minutes : 0),
    total: () => (service && !service.disabled ? result().total : 0),
    /** Throws with a customer-facing message when the step isn't complete. */
    validate() {
      if (!service || service.disabled) return;
      const r = result();
      // Open any group with picks so the customer can see what still needs fixing.
      const before = openGroups.size;
      for (const l of r.lines) {
        const a = catalog.find((x) => x.key === l.add_on_key);
        if (a) openGroups.add(a.side);
      }
      if (openGroups.size !== before) render();
      if (!r.ok) throw new Error(r.errors[0]);
      if (uploading > 0) throw new Error("Please wait for your photos to finish uploading.");
      for (const req of photoRequirements()) {
        const have = photos.filter((p) => p.key === req.key && p.path).length;
        if (have < req.min) {
          throw new Error(`${req.name} needs ${req.min} photo${req.min === 1 ? "" : "s"}. Please add ${req.min - have} more.`);
        }
      }
    },
    reset() {
      picks = [];
      photos = [];
      changed();
    }
  };
}
