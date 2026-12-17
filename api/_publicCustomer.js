// Public booking page: find-or-create the customer and add the vehicle, server-side.
// Replaces the browser doing this with the anon key (and the x-customer-email read policy),
// so no customer data is readable or writable from the browser.
//
// Behavior matches the old page code:
//   * existing customer (same email) → reuse its id; their saved details are NOT changed
//     from the public form (someone could type another person's email);
//   * otherwise a new customer row;
//   * a new vehicle row for this booking, always.
import { randomUUID } from "node:crypto";

const VEHICLE_SIZES = ["compact", "midsized", "oversized"];
const LIMITS = { full_name: 120, email: 254, phone: 40, address: 300, make: 60, model: 60, plate: 20 };

function clean(v, max) {
  const s = typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim();
  return s.length > max ? null : s; // null = too long
}

export class PublicCustomerError extends Error {
  constructor(message) {
    super(message);
    this.statusCode = 400;
  }
}

export function validatePublicCustomer(customer, vehicle) {
  const c = customer || {};
  const v = vehicle || {};
  const out = {
    full_name: clean(c.full_name, LIMITS.full_name),
    email: clean(c.email, LIMITS.email),
    phone: clean(c.phone, LIMITS.phone),
    address: clean(c.address, LIMITS.address),
  };
  for (const [k, val] of Object.entries(out)) {
    if (val === null) throw new PublicCustomerError(`${k.replace("_", " ")} is too long`);
  }
  if (!out.full_name) throw new PublicCustomerError("Name is required");
  if (!out.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw new PublicCustomerError("A valid email is required");
  if (!out.address) throw new PublicCustomerError("Address is required");

  const size = String(v.vehicle_size || "").trim();
  if (!VEHICLE_SIZES.includes(size)) throw new PublicCustomerError("Vehicle size is required");
  let year = null;
  if (v.vehicle_year != null && v.vehicle_year !== "") {
    year = Number(v.vehicle_year);
    const maxYear = new Date().getUTCFullYear() + 2;
    if (!Number.isInteger(year) || year < 1900 || year > maxYear) throw new PublicCustomerError("Vehicle year is not valid");
  }
  const make = clean(v.vehicle_make, LIMITS.make);
  const model = clean(v.vehicle_model, LIMITS.model);
  const plate = clean(v.license_plate, LIMITS.plate);
  if (make === null || model === null || plate === null) throw new PublicCustomerError("Vehicle details are too long");

  return {
    customer: { ...out, phone: out.phone || null },
    vehicle: { vehicle_size: size, vehicle_year: year, vehicle_make: make || null, vehicle_model: model || null, license_plate: plate || null },
  };
}

export async function findOrCreatePublicCustomer(sb, customer, vehicle) {
  const { customer: c, vehicle: v } = validatePublicCustomer(customer, vehicle);

  const { data: existing, error: selErr } = await sb
    .from("customers")
    .select("id")
    .eq("email", c.email)
    .limit(1);
  if (selErr) throw selErr;

  let customer_id;
  let created = false;
  if (existing && existing.length) {
    customer_id = existing[0].id;
  } else {
    customer_id = randomUUID();
    const { error: insErr } = await sb.from("customers").insert([{ id: customer_id, ...c }]);
    if (insErr) {
      // Lost a race with another booking for the same email: reuse that row.
      const { data: again } = await sb.from("customers").select("id").eq("email", c.email).limit(1);
      if (!again || !again.length) throw insErr;
      customer_id = again[0].id;
    } else {
      created = true;
    }
  }

  const vehicle_id = randomUUID();
  const { error: vehErr } = await sb.from("vehicles").insert([{ id: vehicle_id, customer_id, ...v }]);
  if (vehErr) throw vehErr;

  return { customer_id, vehicle_id, created };
}
