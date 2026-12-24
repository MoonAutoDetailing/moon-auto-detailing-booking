/**
 * Centralized discount pricing for regular (non-subscription) bookings.
 * Discount applies to the service itself (base_price) only; add-ons and travel_fee are unchanged.
 */

/**
 * @param {number} basePrice - Service price, without add-ons
 * @param {number} travelFee - Travel fee (not discounted)
 * @param {number} percentOff - 0–100
 * @param {number} [addOnsTotal] - Add-ons (not discounted)
 * @returns {{ base_price: number, travel_fee: number, discount_amount: number, total_price: number }}
 */
export function applyDiscountToPricing(basePrice, travelFee, percentOff, addOnsTotal = 0) {
  const base = Number(basePrice);
  const travel = Number(travelFee);
  const pct = Math.max(0, Math.min(100, Number(percentOff)));
  const discountAmount = Math.round(base * (pct / 100) * 100) / 100;
  const totalPrice = Math.round((base - discountAmount + Number(addOnsTotal) + travel) * 100) / 100;
  return {
    base_price: base,
    travel_fee: travel,
    discount_amount: discountAmount,
    total_price: totalPrice
  };
}
