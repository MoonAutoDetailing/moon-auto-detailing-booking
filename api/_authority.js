// What a manager may approve without the owner (IMP-071). The owner has no limit here.
// Every check runs on the server; admin.html and admin-add-ons.js only mirror it as hints.

export const MANAGER_MAX_DISCOUNT_PERCENT = 40; // off the detail itself, never off add-ons
export const MANAGER_MAX_PURCHASE = 200;

const isOwner = (actor) => actor?.role === "owner";
const usd = (n) => `$${Number(n).toFixed(2)}`;

/** Why this person can't create a code for this percentage, or null. */
export function discountDenied(actor, percentOff) {
  if (isOwner(actor) || Number(percentOff) <= MANAGER_MAX_DISCOUNT_PERCENT) return null;
  return `Managers can give up to ${MANAGER_MAX_DISCOUNT_PERCENT}% off. The owner has to create a bigger discount.`;
}

/**
 * Why this person can't book a service at this custom price, or null.
 * With a list price, a lower custom price is a discount and has the same limit as a code; a
 * higher one is a quote. With no list price (paint correction quotes) every price is a quote.
 */
export function customPriceDenied(actor, customPrice, listPrice) {
  const list = Number(listPrice);
  if (isOwner(actor) || !(list > 0)) return null;
  const lowestCents = Math.ceil(Math.round(list * 100) * (100 - MANAGER_MAX_DISCOUNT_PERCENT) / 100);
  if (Math.round(Number(customPrice) * 100) >= lowestCents) return null;
  return `The lowest price a manager can set for this service is ${usd(lowestCents / 100)} (${MANAGER_MAX_DISCOUNT_PERCENT}% off ${usd(list)}). The owner has to book anything lower.`;
}

/** Why this person can't approve a purchase of this amount, or null. */
export function purchaseDenied(actor, amount) {
  if (isOwner(actor) || !(Number(amount) > MANAGER_MAX_PURCHASE)) return null;
  return `The owner reviews purchases over $${MANAGER_MAX_PURCHASE}`;
}

const ADD_ON_PRICE_FIELDS = ["price_compact", "price_midsized", "price_oversized", "unit_price"];

/**
 * Why this person can't save this add-on, or null. Managers can't discount add-ons, so they
 * can't change a catalog price either (existing = the saved row, null for a new add-on).
 * They can still edit everything else and price quote items on a booking.
 */
export function addOnPriceDenied(actor, existing, next) {
  if (isOwner(actor)) return null;
  if (!existing) return "Only the owner can create an add-on.";
  const price = (v) => (v == null || v === "" ? null : Number(v));
  const changed = existing.pricing_type !== next.pricing_type ||
    ADD_ON_PRICE_FIELDS.some((k) => price(existing[k]) !== price(next[k]));
  return changed ? "Only the owner can change add-on prices." : null;
}
