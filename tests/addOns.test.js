// Booking add-ons: which packages they show on, prices, time, rules between add-ons,
// photo checks and the admin re-price after a change.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeAddOns, eligibleAddOns, priceAddOn, sectionsFor, dropDependents, upgradeSavings, priceLabel, describeLine
} from "../lib/addOns.js";
import { checkRequestPhotos, photoRequirementsFor, recalcBookingAddOnTotals, replaceAddOnBlock, addOnCalendarBlock, isRequestPathForDraft } from "../api/_addOns.js";
import { createFakeSupabase } from "./fakeSupabase.js";

const E1 = "Exterior Detail:1", E2 = "Exterior Detail:2", I1 = "Interior Detail:1", I2 = "Interior Detail:2", C1 = "Combined Package:1", C2 = "Combined Package:2";
const SECTIONS = [
  { key: "front_driver", label: "Front driver" }, { key: "front_passenger", label: "Front passenger" },
  { key: "rear_driver", label: "Rear driver" }, { key: "rear_passenger", label: "Rear passenger" },
  { key: "third_left", label: "3rd row left", sizes: ["oversized"] }, { key: "third_right", label: "3rd row right", sizes: ["oversized"] }
];
const mins = { minutes_compact: 20, minutes_midsized: 25, minutes_oversized: 30 };
// Mirrors the seed in supabase/migrations/20261215120000_add_ons.sql, with test minutes.
const CATALOG = [
  { key: "paint_decon", name: "Paint decontamination", pricing_type: "by_size", price_compact: 50, price_midsized: 60, price_oversized: 70, eligible_services: [E1, C1], ...mins, active: true, sort_order: 10 },
  { key: "hand_wax", name: "Hand wax", pricing_type: "by_size", price_compact: 35, price_midsized: 45, price_oversized: 55, eligible_services: [E1, C1], requires_key: "paint_decon", ...mins, active: true, sort_order: 20 },
  { key: "undercarriage", name: "Undercarriage cleaning", pricing_type: "flat", unit_price: 20, eligible_services: [E1, C1], ...mins, active: true, sort_order: 30 },
  { key: "engine_bay", name: "Engine bay detail", pricing_type: "flat", unit_price: 40, eligible_services: [E1, C1], ...mins, active: true, sort_order: 40 },
  { key: "headlight_restoration", name: "Headlight restoration", pricing_type: "per_unit", unit_price: 30, unit_label: "light", max_quantity: 12, minutes_per_unit: 15, eligible_services: [E1, E2, C1, C2], active: true, sort_order: 50 },
  { key: "scratch_removal", name: "Scratch removal", pricing_type: "quote", starting_price: true, photos_required: true, photos_min: 1, eligible_services: [E1, E2, C1, C2], ...mins, active: true, sort_order: 60 },
  { key: "carpet_shampoo", name: "Carpet shampoo & extraction", pricing_type: "per_section", unit_price: 25, unit_label: "section", minutes_per_unit: 10, sections: [...SECTIONS, { key: "trunk", label: "Trunk" }], eligible_services: [I1, C1], active: true, sort_order: 110 },
  { key: "seat_shampoo", name: "Seat shampoo & extraction", pricing_type: "per_section", unit_price: 40, unit_label: "section", minutes_per_unit: 15, sections: SECTIONS, eligible_services: [I1, C1], active: true, sort_order: 120 },
  { key: "spot_removal", name: "Spot removal", pricing_type: "per_unit", unit_price: 10, unit_label: "spot", max_quantity: 12, minutes_per_unit: 5, starting_price: true, photos_required: true, photos_min: 1, eligible_services: [I1, C1], active: true, sort_order: 130 },
  { key: "pet_hair", name: "Pet hair removal", pricing_type: "by_size", price_compact: 50, price_midsized: 60, price_oversized: 70, starting_price: true, photos_required: true, photos_min: 1, eligible_services: [I1, I2, C1, C2], ...mins, active: true, sort_order: 140 },
  { key: "odor_treatment", name: "Odor treatment", pricing_type: "quote", starting_price: true, eligible_services: [I1, I2, C1, C2], ...mins, active: true, sort_order: 150 },
  { key: "mold_removal", name: "Mold removal", pricing_type: "quote", starting_price: true, photos_required: true, photos_min: 1, eligible_services: [I1, I2, C1, C2], ...mins, active: true, sort_order: 160 }
];
const keys = (list) => list.map((a) => a.key);
const svc = (category, level, vehicleSize, selections) => computeAddOns(CATALOG, { category, level, vehicleSize, selections });

test("add-ons only show on the packages they fit", () => {
  assert.deepEqual(keys(eligibleAddOns(CATALOG, "Exterior Detail", 1)), ["paint_decon", "hand_wax", "undercarriage", "engine_bay", "headlight_restoration", "scratch_removal"]);
  assert.deepEqual(keys(eligibleAddOns(CATALOG, "Exterior Detail", 2)), ["headlight_restoration", "scratch_removal"]);
  assert.deepEqual(keys(eligibleAddOns(CATALOG, "Interior Detail", 1)), ["carpet_shampoo", "seat_shampoo", "spot_removal", "pet_hair", "odor_treatment", "mold_removal"]);
  assert.deepEqual(keys(eligibleAddOns(CATALOG, "Interior Detail", 2)), ["pet_hair", "odor_treatment", "mold_removal"]);
  assert.equal(eligibleAddOns(CATALOG, "Combined Package", 1).length, 12);
  assert.deepEqual(keys(eligibleAddOns(CATALOG, "Combined Package", 2)), ["headlight_restoration", "scratch_removal", "pet_hair", "odor_treatment", "mold_removal"]);
  assert.deepEqual(eligibleAddOns(CATALOG, "Monthly Detail", 1), []);
  assert.deepEqual(eligibleAddOns(CATALOG, "Paint Correction Quote", 1), []);
});

test("an interior add-on is refused on an exterior job, and nothing goes on Monthly Detail", () => {
  const r = svc("Exterior Detail", 1, "compact", [{ key: "pet_hair" }]);
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /can't be added to this service/);
  assert.equal(svc("Monthly Detail", 1, "compact", [{ key: "paint_decon" }]).ok, false);
});

test("prices by size, flat, per light and per spot", () => {
  const ext = svc("Exterior Detail", 1, "oversized", [{ key: "paint_decon" }, { key: "hand_wax" }, { key: "undercarriage" }, { key: "engine_bay" }, { key: "headlight_restoration", quantity: 3 }]);
  assert.equal(ext.ok, true);
  assert.deepEqual(ext.lines.map((l) => l.price), [70, 55, 20, 40, 90]);
  assert.equal(ext.total, 70 + 55 + 20 + 40 + 90); // 275
  assert.equal(svc("Interior Detail", 1, "midsized", [{ key: "spot_removal", quantity: 4 }]).total, 40);
  assert.equal(svc("Exterior Detail", 2, "compact", [{ key: "headlight_restoration", quantity: 99 }]).lines[0].quantity, 12);
});

test("carpet and seats are priced per section; 3rd row only exists on oversized; trunk is carpet only", () => {
  const all = (a, size) => sectionsFor(CATALOG.find((x) => x.key === a), size).map((s) => s.key);
  assert.deepEqual(all("carpet_shampoo", "compact"), ["front_driver", "front_passenger", "rear_driver", "rear_passenger", "trunk"]);
  assert.equal(all("carpet_shampoo", "oversized").length, 7);
  assert.equal(all("seat_shampoo", "oversized").length, 6);
  assert.ok(!all("seat_shampoo", "oversized").includes("trunk"));

  const maxOver = svc("Interior Detail", 1, "oversized", [
    { key: "carpet_shampoo", sections: all("carpet_shampoo", "oversized") },
    { key: "seat_shampoo", sections: all("seat_shampoo", "oversized") }
  ]);
  assert.deepEqual(maxOver.lines.map((l) => l.price), [175, 240]);
  const maxCompact = svc("Interior Detail", 1, "compact", [
    { key: "carpet_shampoo", sections: [...all("carpet_shampoo", "compact"), "third_left"] }, // 3rd row ignored on compact
    { key: "seat_shampoo", sections: all("seat_shampoo", "compact") }
  ]);
  assert.deepEqual(maxCompact.lines.map((l) => l.price), [125, 160]);
  assert.equal(svc("Interior Detail", 1, "compact", [{ key: "carpet_shampoo", sections: [] }]).ok, false);
});

test("hand wax needs paint decon; removing decon drops the wax", () => {
  const r = svc("Exterior Detail", 1, "compact", [{ key: "hand_wax" }]);
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /needs Paint decontamination/);
  assert.equal(svc("Exterior Detail", 1, "compact", [{ key: "paint_decon" }]).ok, true);
  assert.deepEqual(dropDependents(CATALOG, [{ key: "hand_wax" }, { key: "engine_bay" }]), [{ key: "engine_bay" }]);
});

test("quote items have no price, still add their time, and flag the booking", () => {
  const r = svc("Combined Package", 2, "midsized", [{ key: "scratch_removal" }, { key: "headlight_restoration", quantity: 2 }]);
  assert.equal(r.ok, true);
  assert.equal(r.lines[0].price, null);
  assert.equal(r.total, 60);
  assert.equal(r.minutes, 25 + 30);
  assert.equal(r.quotePending, true);
  assert.equal(priceLabel(CATALOG.find((a) => a.key === "scratch_removal"), "compact"), "Quote");
  assert.equal(priceLabel(CATALOG.find((a) => a.key === "pet_hair"), "oversized"), "Starting at $70");
  assert.equal(priceLabel(CATALOG.find((a) => a.key === "carpet_shampoo"), "compact"), "$25 per section");
});

test("time: by size, per unit and per section", () => {
  const r = svc("Combined Package", 1, "oversized", [
    { key: "paint_decon" }, { key: "spot_removal", quantity: 3 }, { key: "carpet_shampoo", sections: ["front_driver", "trunk"] }
  ]);
  assert.equal(r.minutes, 30 + 3 * 5 + 2 * 10);
});

test("an add-on without minutes can't be booked by a customer; admin can still add it", () => {
  const noMins = CATALOG.map((a) => (a.key === "engine_bay" ? { ...a, minutes_compact: null } : a));
  const input = { category: "Exterior Detail", level: 1, vehicleSize: "compact", selections: [{ key: "engine_bay" }] };
  assert.equal(computeAddOns(noMins, input).ok, false);
  const inactive = CATALOG.map((a) => (a.key === "engine_bay" ? { ...a, active: false } : a));
  assert.equal(computeAddOns(inactive, input).ok, false);
  assert.equal(computeAddOns(inactive, input, { allowInactive: true }).ok, true);
});

test("photos are required for spot removal, pet hair, mold, scratches and the paint correction visit", () => {
  const r = svc("Combined Package", 1, "compact", [{ key: "spot_removal", quantity: 2 }, { key: "pet_hair" }, { key: "mold_removal" }, { key: "scratch_removal" }, { key: "odor_treatment" }]);
  assert.deepEqual(r.photoRequirements.map((p) => p.key).sort(), ["mold_removal", "pet_hair", "scratch_removal", "spot_removal"]);
  const visit = photoRequirementsFor({ service: { category: "Paint Correction Quote", level: 1 } }, { photoRequirements: [] });
  assert.deepEqual(visit, [{ key: "paint_correction_quote", name: "Paint correction quote", min: 2 }]);
});

test("upgrade nudge only when the included add-ons cost more than Level 2", () => {
  // Exterior compact: Level 2 is $80 more. Decon + wax + undercarriage + engine bay = $145.
  const r = svc("Exterior Detail", 1, "compact", [{ key: "paint_decon" }, { key: "hand_wax" }, { key: "undercarriage" }, { key: "engine_bay" }, { key: "headlight_restoration" }]);
  const included = ["paint_decon", "hand_wax", "undercarriage", "engine_bay"];
  assert.equal(upgradeSavings({ lines: r.lines, level: 1, upgradePriceDifference: 80, includedInLevel2Keys: included }), 65);
  const small = svc("Exterior Detail", 1, "compact", [{ key: "undercarriage" }]);
  assert.equal(upgradeSavings({ lines: small.lines, level: 1, upgradePriceDifference: 80, includedInLevel2Keys: included }), null);
});

const DRAFT = "11111111-2222-4333-8444-555555555555";
const P1 = `requests/${DRAFT}/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.jpg`;
const P2 = `requests/${DRAFT}/aaaaaaaa-bbbb-4ccc-8ddd-ffffffffffff.jpg`;
function storageWith(names) {
  return {
    storage: { from: () => ({ list: async () => ({ data: names.map((name) => ({ name })), error: null }) }) },
    from: () => ({ select: () => ({ in: async () => ({ data: [], error: null }) }) }),
  };
}

test("request photos must be in this draft's folder and really uploaded", async () => {
  assert.equal(isRequestPathForDraft(P1, DRAFT), true);
  assert.equal(isRequestPathForDraft(`jobs/${DRAFT}/x.jpg`, DRAFT), false);
  const reqs = [{ key: "pet_hair", name: "Pet hair removal", min: 1 }];
  const sb = storageWith([P1.split("/").pop()]);
  const ok = await checkRequestPhotos(sb, { draftId: DRAFT, photos: [{ path: P1, key: "pet_hair" }], requirements: reqs });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.rows, [{ add_on_key: "pet_hair", storage_path: P1 }]);
  const notUploaded = await checkRequestPhotos(sb, { draftId: DRAFT, photos: [{ path: P2, key: "pet_hair" }], requirements: reqs });
  assert.equal(notUploaded.ok, false);
  const none = await checkRequestPhotos(sb, { draftId: null, photos: [], requirements: [] });
  assert.deepEqual(none, { ok: true, rows: [] });
});

test("admin re-price: add-ons move; the discount is on the service only; travel fee stays", async () => {
  // Service $200 + travel $30, 10% code. Booked with $50 of add-ons: discount 20, total 260.
  const sb = createFakeSupabase({
    bookings: [{ id: "b1", base_price: 200, travel_fee: 30, discount_percent: 10, discount_amount: 20, add_ons_total: 50, total_price: 260 }],
    booking_add_ons: [
      { id: "l1", booking_id: "b1", add_on_key: "pet_hair", price: 50, minutes: 20, created_at: "1" },
      { id: "l2", booking_id: "b1", add_on_key: "mold_removal", price: 80, minutes: 30, created_at: "2" } // quote just set to $80
    ]
  });
  const out = await recalcBookingAddOnTotals(sb, "b1");
  assert.equal(out.add_ons_total, 130);
  assert.equal(out.discount_amount, 20); // 10% of 200
  assert.equal(out.total_price, 340);    // 200 + 130 - 20 + 30
  assert.equal(out.add_ons_minutes, 50);
  assert.equal(out.add_ons_quote_pending, false);
});

test("calendar description keeps one add-on block at the end", () => {
  const block = addOnCalendarBlock([{ add_on_key: "carpet_shampoo", name: "Carpet shampoo", pricing_type: "per_section", sections: ["front_driver", "trunk"], price: 50 }], CATALOG);
  assert.equal(block, "Add-ons:\n• Carpet shampoo (Front driver, Trunk) — $50.00");
  const desc = replaceAddOnBlock("Customer: A\nTotal: $1", block);
  assert.equal(replaceAddOnBlock(desc, block), desc);
  assert.equal(replaceAddOnBlock(desc, ""), "Customer: A\nTotal: $1");
  assert.equal(describeLine({ name: "Headlights", pricing_type: "per_unit", quantity: 3 }), "Headlights × 3");
});

test("the crew sees what add-ons to do, not what they cost", async () => {
  const { crewJobView } = await import("../api/_jobs.js");
  const view = crewJobView({
    id: "b1", add_ons_minutes: 45,
    booking_add_ons: [
      { add_on_key: "carpet_shampoo", name: "Carpet shampoo", pricing_type: "per_section", quantity: 2, sections: ["front_driver", "trunk"], price: 50 },
      { add_on_key: "headlight_restoration", name: "Headlight restoration", pricing_type: "per_unit", quantity: 2, sections: [] }
    ]
  });
  assert.deepEqual(view.add_ons, ["Carpet shampoo (Front driver, Trunk)", "Headlight restoration × 2"]);
  assert.equal(view.add_ons_minutes, 45);
});
