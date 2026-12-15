import crypto from "crypto";
import { createClient } from "@supabase/supabase-js";
import { google } from "googleapis";
import { checkAvailability } from "./_availability.js";
import getTravelMinutes from "./_routing/getTravelMinutes.js";
import { linkBookingToCycle, pushbackFeeFor } from "./_subscriptions/cycleState.js";
import { getActiveDiscountCode, normalizeDiscountCode } from "./_discountCode.js";
import { applyDiscountToPricing } from "../lib/discount.js";
import { isSoloMode } from "./_staffingOverrides.js";
import { computeSoloEffectiveDuration } from "./_soloModeDuration.js";
import { resolveBookingAddOns, saveBookingAddOns, photoRequirementsFor, checkRequestPhotos, saveBookingPhotos } from "./_addOns.js";

const BASE_ADDRESS = process.env.BASE_ADDRESS;
const BUSINESS_TZ = "America/New_York";

function requireEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env ${name}`);
  return v;
}

const addMinutes = (d, m) => new Date(d.getTime() + m * 60000);

function tzOffsetMinutes(date, timeZone) {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  });
  const parts = dtf.formatToParts(date);
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  const asUTC = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    Number(map.hour),
    Number(map.minute),
    Number(map.second)
  );
  return (asUTC - date.getTime()) / 60000;
}

function getOffsetHoursForDay(dayStr) {
  const probe = new Date(`${dayStr}T12:00:00Z`);
  return -tzOffsetMinutes(probe, BUSINESS_TZ) / 60;
}

function getDayStartUtcForBusinessTZ(dayStr) {
  const offH = getOffsetHoursForDay(dayStr);
  return new Date(Date.parse(`${dayStr}T00:00:00Z`) + offH * 3600000);
}

function getBusinessUtcHours(dayStr) {
  const offH = getOffsetHoursForDay(dayStr);
  return {
    openUtcHour: 8 + offH,
    closeUtcHour: 18 + offH
  };
}

async function fetchCalendarBlocksForDay(dayDate, openUtcHour, closeUtcHour) {
  const dayEnd = addMinutes(dayDate, 1440);
  const calendarId = requireEnv("GOOGLE_CALENDAR_ID").trim();
  const saJson = requireEnv("GOOGLE_SERVICE_ACCOUNT_JSON");
  const creds = JSON.parse(Buffer.from(saJson, "base64").toString("utf-8"));
  const auth = new google.auth.JWT({
    email: creds.client_email,
    key: creds.private_key.replace(/\\n/g, "\n"),
    scopes: ["https://www.googleapis.com/auth/calendar.readonly"]
  });
  const calendar = google.calendar({ version: "v3", auth });
  const resp = await calendar.events.list({
    calendarId,
    timeMin: dayDate.toISOString(),
    timeMax: dayEnd.toISOString(),
    singleEvents: true,
    orderBy: "startTime",
    showDeleted: false,
    maxResults: 2500
  });
  const items = resp.data.items || [];
  return items
    .filter((e) => e.status !== "cancelled")
    .map((e) => {
      if (e.start?.dateTime && e.end?.dateTime) {
        return { start: new Date(e.start.dateTime), end: new Date(e.end.dateTime), location: (e.location || "").trim() };
      }
      if (e.start?.date && e.end?.date) {
        const d = new Date(dayDate);
        d.setUTCHours(openUtcHour, 0, 0, 0);
        const end = new Date(dayDate);
        end.setUTCHours(closeUtcHour, 0, 0, 0);
        return { start: d, end, location: (e.location || "").trim() };
      }
      return null;
    })
    .filter(Boolean);
}

function getPrevBooking(bookingsByEnd, start) {
  if (!bookingsByEnd || !bookingsByEnd.length) return null;
  const t = start.getTime();
  let lo = 0, hi = bookingsByEnd.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const midEnd = new Date(bookingsByEnd[mid].scheduled_end).getTime();
    if (midEnd <= t) { ans = mid; lo = mid + 1; } else { hi = mid - 1; }
  }
  return ans >= 0 ? bookingsByEnd[ans] : null;
}

function travelFeeFromMinutes(minutes) {
  const m = Number(minutes);
  if (!Number.isFinite(m) || m <= 30) return 0;
  if (m <= 40) return 30;
  if (m <= 50) return 40;
  if (m <= 60) return 50;
  return 50;
}

export async function createBookingCore({
  body,
  status = "pending",
  allowDiscount = true,
  allowSubscription = true,
  allowAvailabilityOverride = false,
  adminPriceOverride = null,
  // Admin may add an add-on that is switched off and book without the customer's photos.
  allowInactiveAddOns = false,
  requirePhotos = true,
  // Pre-validated maintenance cycle booking: { subscription, cycle, price: { base_price, price_mode } }.
  // Only create-member-booking / admin cycle booking pass this; the browser can't.
  memberCycle = null
}) {
  const {
    customer_id,
    vehicle_id,
    scheduled_start,
    scheduled_end,
    service_address,
    service_variant_id,
    customer_notes: customer_notesRaw
  } = body;

  const customer_notes = (customer_notesRaw != null && String(customer_notesRaw).trim() !== "")
    ? String(customer_notesRaw).trim()
    : null;

  if (!customer_id || !vehicle_id || !scheduled_start || !scheduled_end || !service_address || !service_variant_id) {
    return {
      ok: false,
      statusCode: 400,
      body: {
        ok: false,
        message: "Missing required fields: customer_id, vehicle_id, scheduled_start, scheduled_end, service_address, service_variant_id"
      }
    };
  }

  const supabase = createClient(
    requireEnv("SUPABASE_URL"),
    requireEnv("SUPABASE_SERVICE_ROLE_KEY")
  );

  const { data: variantRow } = await supabase
    .from("service_variants")
    .select("price, vehicle_size, duration_minutes, service:services(category, level)")
    .eq("id", service_variant_id)
    .single();
  if (!variantRow || variantRow.price == null) {
    return { ok: false, statusCode: 400, body: { ok: false, message: "Invalid service variant." } };
  }
  if (adminPriceOverride != null) {
    const overrideBasePrice = Number(adminPriceOverride.base_price);
    if (!Number.isFinite(overrideBasePrice) || overrideBasePrice <= 0) {
      return { ok: false, statusCode: 400, body: { ok: false, message: "Invalid admin price override." } };
    }
    adminPriceOverride = { base_price: overrideBasePrice };
  }

  // Add-ons: priced and timed here (never trust the browser's numbers).
  const addOnPicks = Array.isArray(body.add_ons) ? body.add_ons.filter(Boolean) : [];
  if (addOnPicks.length && memberCycle) {
    return { ok: false, statusCode: 400, body: { ok: false, addOnsInvalid: true, message: "Add-ons can't be added to maintenance plan bookings." } };
  }
  const addOns = await resolveBookingAddOns(supabase, {
    variantRow,
    selections: addOnPicks,
    allowInactive: allowInactiveAddOns
  });
  if (!addOns.ok) {
    console.log("BOOKING_ADD_ONS_REJECTED", { service_variant_id, errors: addOns.errors });
    return { ok: false, statusCode: 400, body: { ok: false, addOnsInvalid: true, message: addOns.errors[0] } };
  }

  // Photos the customer uploaded with the request (spot removal, pet hair, mold, scratches,
  // paint correction quote). Checked before the booking is written.
  const photoRequirements = photoRequirementsFor(variantRow, addOns);
  const photoCheck = await checkRequestPhotos(supabase, {
    draftId: body.photo_draft_id,
    photos: body.photos,
    requirements: requirePhotos ? photoRequirements : photoRequirements.map((r) => ({ ...r, min: 0 }))
  });
  if (!photoCheck.ok) {
    return { ok: false, statusCode: 400, body: { ok: false, photosMissing: true, message: photoCheck.message } };
  }

  let effectiveScheduledEnd = scheduled_end;
  const dayStr = scheduled_start.slice(0, 10);
  const durationWithAddOns = variantRow.duration_minutes != null
    ? Number(variantRow.duration_minutes) + addOns.minutes
    : null;
  if (!allowAvailabilityOverride && await isSoloMode(supabase, dayStr) && variantRow.duration_minutes != null) {
    const category = variantRow.service?.category ?? null;
    const level = variantRow.service?.level ?? null;
    const vehicleSize = variantRow.vehicle_size ?? null;
    const soloResult = computeSoloEffectiveDuration(
      durationWithAddOns,
      category,
      level,
      vehicleSize
    );
    const startDate = new Date(scheduled_start);
    const endDate = new Date(startDate.getTime() + soloResult.effective_duration_minutes * 60000);
    effectiveScheduledEnd = endDate.toISOString();
  } else if (addOns.minutes > 0 && durationWithAddOns != null) {
    // Add-on time lengthens the job; the end time is derived here, not taken from the browser.
    effectiveScheduledEnd = new Date(new Date(scheduled_start).getTime() + durationWithAddOns * 60000).toISOString();
  }

  if (!allowAvailabilityOverride) {
    const isAvailable = await checkAvailability(scheduled_start, effectiveScheduledEnd);
    if (!isAvailable) {
      return { ok: false, statusCode: 409, body: { ok: false, message: "Time slot no longer available." } };
    }
  }

  let base_price = Number(variantRow.price);
  if (adminPriceOverride != null) {
    base_price = adminPriceOverride.base_price;
  } else if (memberCycle) {
    base_price = Number(memberCycle.price.base_price);
  }
  // Sign-up bookings (subscription_mode) are the first service and are charged full price;
  // member pricing starts once the plan is active.

  const dayDate = getDayStartUtcForBusinessTZ(dayStr);
  const dayEnd = addMinutes(dayDate, 1440);
  const { openUtcHour, closeUtcHour } = getBusinessUtcHours(dayStr);

  const { data: dayBookings } = await supabase
    .from("bookings")
    .select("scheduled_start, scheduled_end, service_address, status")
    .in("status", ["confirmed", "pending", "completed"])
    .gte("scheduled_start", dayDate.toISOString())
    .lte("scheduled_start", dayEnd.toISOString());
  const blockingBookings = (dayBookings || []).filter(b => ["confirmed", "pending", "completed"].includes(b.status));

  const calendarBlocks = await fetchCalendarBlocksForDay(dayDate, openUtcHour, closeUtcHour);
  const calendarAsBookings = calendarBlocks.map(b => ({
    scheduled_start: b.start.toISOString(),
    scheduled_end: b.end.toISOString(),
    service_address: (b.location && b.location.trim().length > 5) ? b.location.trim() : (BASE_ADDRESS || "")
  }));
  const travelBookings = [...blockingBookings, ...calendarAsBookings].sort(
    (a, b) => new Date(a.scheduled_end) - new Date(b.scheduled_end)
  );
  const bookingStart = new Date(scheduled_start);
  const prev = getPrevBooking(travelBookings, bookingStart);
  const origin = prev ? (prev.service_address || "").trim() : (BASE_ADDRESS || "");
  const serviceAddressTrim = (service_address || "").trim();

  const memoryCache = { geocodeCache: new Map(), routeCache: new Map() };
  let travel_minutes;
  try {
    travel_minutes = await getTravelMinutes(origin || BASE_ADDRESS, serviceAddressTrim, memoryCache, { strict: true });
  } catch (routingErr) {
    return {
      ok: false,
      statusCode: 400,
      body: {
        ok: false,
        message: "We couldn't verify travel time for this address. Please double-check the address or try again."
      }
    };
  }
  if (travel_minutes > 60) {
    return { ok: false, statusCode: 409, body: { ok: false, message: "This address is outside our service radius for that time." } };
  }
  const travel_fee = travelFeeFromMinutes(travel_minutes);

  const pushbackFee = memberCycle ? pushbackFeeFor(memberCycle.cycle, base_price) : null;

  // Discount codes come off the service and its add-ons; the travel fee is never discounted.
  const serviceSubtotal = Math.round((base_price + addOns.total) * 100) / 100;
  let total_price = serviceSubtotal + travel_fee + (pushbackFee?.pushback_fee_amount || 0);
  let discount_code = null;
  let discount_percent = null;
  let discount_amount = null;
  const discountCodeRaw = allowDiscount ? body.discount_code : null;
  if (memberCycle && (discountCodeRaw != null && String(discountCodeRaw).trim() !== "")) {
    return {
      ok: false,
      statusCode: 400,
      body: {
        ok: false,
        discountInvalid: true,
        message: "Discount codes cannot be applied to subscription bookings."
      }
    };
  }
  if (!memberCycle && discountCodeRaw != null && String(discountCodeRaw).trim() !== "") {
    const codeNormalized = normalizeDiscountCode(discountCodeRaw);
    const discount = await getActiveDiscountCode(supabase, codeNormalized);
    if (!discount) {
      return {
        ok: false,
        statusCode: 400,
        body: {
          ok: false,
          discountInvalid: true,
          message: "This discount code is no longer valid. Please review the price and remove the code or try again."
        }
      };
    }
    const applied = applyDiscountToPricing(serviceSubtotal, travel_fee, discount.percent_off);
    discount_code = discount.code;
    discount_percent = discount.percent_off;
    discount_amount = applied.discount_amount;
    total_price = applied.total_price;
  }

  const manage_token = crypto.randomUUID();
  const insertPayload = {
    customer_id,
    vehicle_id,
    service_variant_id,
    service_address,
    scheduled_start,
    scheduled_end: effectiveScheduledEnd,
    status,
    manage_token,
    travel_minutes,
    travel_fee,
    base_price,
    total_price
  };
  if (customer_notes != null) {
    insertPayload.customer_notes = customer_notes;
  }
  if (addOns.lines.length) {
    insertPayload.add_ons_total = addOns.total;
    insertPayload.add_ons_minutes = addOns.minutes;
    insertPayload.add_ons_quote_pending = addOns.quotePending;
  }
  if (discount_code != null) {
    insertPayload.discount_code = discount_code;
    insertPayload.discount_percent = discount_percent;
    insertPayload.discount_amount = discount_amount;
  }
  const { data: booking, error: insertErr } = await supabase
    .from("bookings")
    .insert(insertPayload)
    .select("id, manage_token")
    .single();

  if (insertErr) {
    if (insertErr.code === "23P01" || (insertErr.message || "").includes("bookings_no_overlap")) {
      return { ok: false, statusCode: 409, body: { ok: false, message: "Time slot no longer available." } };
    }
    console.error("[create-booking] insert error", insertErr);
    return { ok: false, statusCode: 500, body: { ok: false, message: "Booking creation failed. Please try again." } };
  }

  if (!booking) {
    return { ok: false, statusCode: 500, body: { ok: false, message: "Booking creation failed. Please try again." } };
  }

  const bookingId = booking.id;

  if (addOns.lines.length || photoCheck.rows.length) {
    try {
      await saveBookingAddOns(supabase, bookingId, addOns.lines);
      await saveBookingPhotos(supabase, bookingId, photoCheck.rows);
    } catch (saveErr) {
      console.error("BOOKING_ADD_ONS_SAVE_FAILED", { bookingId, error: saveErr });
      const { error: delErr } = await supabase.from("bookings").delete().eq("id", bookingId);
      if (delErr) console.error("BOOKING_CLEANUP_FAILED", { bookingId, error: delErr });
      return { ok: false, statusCode: 500, body: { ok: false, message: "Booking creation failed. Please try again." } };
    }
  }

  if (memberCycle) {
    const linked = await linkBookingToCycle(supabase, {
      subscription: memberCycle.subscription,
      cycle: memberCycle.cycle,
      bookingId,
      priceMode: memberCycle.price.price_mode,
      pushbackFeeApplied: pushbackFee.pushback_fee_applied,
      pushbackFeeAmount: pushbackFee.pushback_fee_amount,
      adminOverride: memberCycle.adminOverride === true,
      actor: memberCycle.actor || "customer"
    });
    if (!linked.ok) {
      const { error: delErr } = await supabase.from("bookings").delete().eq("id", bookingId);
      if (delErr) console.error("BOOKING_CLEANUP_FAILED", { bookingId, error: delErr });
      return { ok: false, statusCode: 409, body: { ok: false, message: "This maintenance window already has a booking." } };
    }
  }

  return { ok: true, booking, bookingId, manage_token: booking.manage_token };
}
