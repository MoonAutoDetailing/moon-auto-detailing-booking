import { createClient } from "@supabase/supabase-js";
import { google } from "googleapis";
import twilio from "twilio";
import { sendBookingConfirmedEmailCore } from "../lib/email/sendBookingConfirmedEmail.js";
import { reconcileCustomerLifecycle, syncCrmProfileStage } from "./_crmWorkflow.js";
import { loadBookingAddOns, loadAddOnCatalog, addOnCalendarBlock } from "./_addOns.js";

export async function confirmBookingCore({ bookingId, sendCustomerEmail = true }) {
  if (!bookingId) {
    return { ok: false, statusCode: 400, body: { ok: false, message: "Missing bookingId" } };
  }

  const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );

  const { data: booking, error: bookingError } = await supabase
    .from("bookings")
    .select("*")
    .eq("id", bookingId)
    .single();

  if (bookingError || !booking) {
    return { ok: false, statusCode: 404, body: { ok: false, message: "Booking not found" } };
  }

  if (booking.google_event_id) {
    if (booking.status !== "confirmed") {
      const { error: healError } = await supabase
        .from("bookings")
        .update({ status: "confirmed" })
        .eq("id", bookingId);
      if (healError) {
        console.error("SUPABASE UPDATE FAILED", healError);
        return { ok: false, statusCode: 500, body: { ok: false, message: "Database update failed" } };
      }
    }
    await syncCrmProfileStage(supabase, booking.customer_id, {
      lifecycle_stage: "confirmed",
      status: "active"
    });
    await reconcileCustomerLifecycle(supabase, booking.customer_id);
    return { ok: true, statusCode: 200, body: { ok: true, alreadyConfirmed: true } };
  }

  if (booking.status !== "pending") {
    return { ok: false, statusCode: 409, body: { ok: false, message: "Booking not pending" } };
  }

  const { data: locked, error: lockError } = await supabase
    .from("bookings")
    .update({ status: "confirming" })
    .eq("id", bookingId)
    .eq("status", "pending")
    .select("id");

  if (lockError) {
    return { ok: false, statusCode: 500, body: { ok: false, message: "Failed to lock booking" } };
  }

  if (!locked || locked.length === 0) {
    return { ok: false, statusCode: 409, body: { ok: false, message: "Already being confirmed" } };
  }

  const { data: customer, error: customerError } = await supabase
    .from("customers")
    .select("full_name, email, phone, sms_opt_out")
    .eq("id", booking.customer_id)
    .single();

  if (customerError || !customer) {
    await supabase.from("bookings").update({ status: "pending" }).eq("id", bookingId).eq("status", "confirming");
    return { ok: false, statusCode: 500, body: { ok: false, message: "Failed to load customer" } };
  }

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("vehicle_year, vehicle_make, vehicle_model, license_plate")
    .eq("id", booking.vehicle_id)
    .single();

  const { data: variant, error: variantError } = await supabase
    .from("service_variants")
    .select("duration_minutes, service_id")
    .eq("id", booking.service_variant_id)
    .single();

  if (variantError || !variant) {
    await supabase.from("bookings").update({ status: "pending" }).eq("id", bookingId).eq("status", "confirming");
    return { ok: false, statusCode: 500, body: { ok: false, message: "Failed to load service variant" } };
  }

  const { data: service, error: serviceError } = await supabase
    .from("services")
    .select("category, level")
    .eq("id", variant.service_id)
    .single();

  if (serviceError || !service) {
    await supabase.from("bookings").update({ status: "pending" }).eq("id", bookingId).eq("status", "confirming");
    return { ok: false, statusCode: 500, body: { ok: false, message: "Failed to load service" } };
  }

  const calendarId = process.env.GOOGLE_CALENDAR_ID.trim();
  const decoded = Buffer.from(process.env.GOOGLE_SERVICE_ACCOUNT_JSON, "base64").toString("utf-8");
  const creds = JSON.parse(decoded);

  const auth = new google.auth.JWT({
    email: creds.client_email,
    key: creds.private_key.replace(/\\n/g, "\n"),
    scopes: ["https://www.googleapis.com/auth/calendar"]
  });

  const calendar = google.calendar({ version: "v3", auth });

  const formattedService = service.category === "Paint Correction Quote"
    ? "Paint Correction Quote Visit"
    : `${service.category} Detail Level ${service.level}`;

  // Add-ons go at the end of the event description (admin edits replace that block).
  let addOnLines = [];
  let addOnCatalog = [];
  if (Number(booking.add_ons_minutes) > 0 || Number(booking.add_ons_total) > 0 || booking.add_ons_quote_pending) {
    try {
      [addOnLines, addOnCatalog] = await Promise.all([loadBookingAddOns(supabase, bookingId), loadAddOnCatalog(supabase)]);
    } catch (addOnErr) {
      console.error("CONFIRM_ADD_ONS_LOAD_FAILED", { bookingId, error: addOnErr?.message || addOnErr });
    }
  }

  const formattedVehicle = [
    vehicle?.vehicle_year,
    vehicle?.vehicle_make,
    vehicle?.vehicle_model
  ].filter(Boolean).join(" ");

  const formattedLicense = vehicle?.license_plate ? ` (${vehicle.license_plate})` : "";

  const summary = `${formattedService} — ${customer.full_name}`;

  const totalPrice = booking.total_price != null ? Number(booking.total_price) : null;
  const totalPriceLine = Number.isFinite(totalPrice) ? `Total: $${totalPrice.toFixed(2)}` : "";
  const notesLine = (booking.customer_notes != null && String(booking.customer_notes).trim() !== "")
    ? `Notes: ${String(booking.customer_notes).trim()}`
    : "";
  const description = [
    `Customer: ${customer.full_name}`,
    `Phone: ${customer.phone || "—"}`,
    `Vehicle: ${formattedVehicle}${formattedLicense}`,
    `Service: ${formattedService}`,
    totalPriceLine,
    notesLine,
    addOnCalendarBlock(addOnLines, addOnCatalog)
  ].filter(Boolean).join("\n");

  let googleEventId = null;

  try {
    const calendarResponse = await calendar.events.insert({
      calendarId,
      requestBody: {
        summary,
        location: booking.service_address,
        description,
        start: { dateTime: booking.scheduled_start },
        end: { dateTime: booking.scheduled_end }
      }
    });

    googleEventId = calendarResponse.data.id;
    const googleEventHtmlLink = calendarResponse.data.htmlLink;

    const { data: updated, error: finalizeError } = await supabase
      .from("bookings")
      .update({
        status: "confirmed",
        google_event_id: googleEventId,
        google_event_html_link: googleEventHtmlLink
      })
      .eq("id", bookingId)
      .eq("status", "confirming")
      .is("google_event_id", null)
      .select("id");

    if (finalizeError || !updated || updated.length === 0) {
      try {
        await calendar.events.delete({ calendarId, eventId: googleEventId });
      } catch (e) {
        console.error("CLEANUP DELETE EVENT FAILED:", e);
      }

      await supabase
        .from("bookings")
        .update({ status: "pending" })
        .eq("id", bookingId)
        .eq("status", "confirming");

      return { ok: false, statusCode: 409, body: { ok: false, message: "Finalize failed; event cleaned up" } };
    }
    await syncCrmProfileStage(supabase, booking.customer_id, {
      lifecycle_stage: "confirmed",
      status: "active"
    });
    await reconcileCustomerLifecycle(supabase, booking.customer_id);
  } catch (eventErr) {
    await supabase
      .from("bookings")
      .update({ status: "pending" })
      .eq("id", bookingId)
      .eq("status", "confirming");
    console.error("[ADMIN_BOOKING] calendar_creation_failed booking_id=" + bookingId, eventErr);
    throw eventErr;
  }

  if (
    process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    process.env.TWILIO_PHONE_NUMBER &&
    customer.phone &&
    !customer.sms_opt_out
  ) {
    try {
      const client = twilio(
        process.env.TWILIO_ACCOUNT_SID,
        process.env.TWILIO_AUTH_TOKEN
      );

      const formatted = new Date(booking.scheduled_start)
        .toLocaleString("en-US", { timeZone: "America/New_York" });

      const sms = await client.messages.create({
        body: `Hi ${customer.full_name}, your Moon Auto Detailing appointment is confirmed for ${formatted}. Reply STOP to opt out.`,
        from: process.env.TWILIO_PHONE_NUMBER,
        to: customer.phone
      });

      await supabase.from("booking_communications").insert({
        booking_id: booking.id,
        type: "confirmation",
        status: "sent",
        sent_at: new Date().toISOString(),
        provider_message_id: sms.sid
      });
    } catch (smsError) {
      console.error("SMS ERROR:", smsError);
    }
  }

  if (sendCustomerEmail) {
    const { data: variantRow, error: variantErr } = await supabase
      .from("service_variants")
      .select(`price, service:services(category,level)`)
      .eq("id", booking.service_variant_id)
      .single();

    if (variantErr) {
      console.error("Service variant lookup failed:", variantErr);
    }

    const price = variantRow?.price ?? null;
    const data = { service_variant: variantRow };

    const emailResult = await sendBookingConfirmedEmailCore({
      email: customer.email,
      fullName: customer.full_name,
      start: booking.scheduled_start,
      end: booking.scheduled_end,
      address: booking.service_address,
      manageToken: booking.manage_token || null,
      data,
      price,
      basePrice: booking.base_price ?? null,
      travelFee: booking.travel_fee ?? null,
      totalPrice: booking.total_price ?? null,
      discountCode: booking.discount_code ?? null,
      discountPercent: booking.discount_percent ?? null,
      discountAmount: booking.discount_amount ?? null,
      addOns: addOnLines
    });

    if (!emailResult?.success) {
      console.error("Confirmation email failed:", emailResult?.error);
      try {
        await calendar.events.delete({ calendarId, eventId: googleEventId });
      } catch (e) {
        console.error("CLEANUP DELETE EVENT FAILED:", e);
      }
      await supabase
        .from("bookings")
        .update({
          status: "pending",
          google_event_id: null,
          google_event_html_link: null
        })
        .eq("id", bookingId);
      return { ok: false, statusCode: 500, body: { ok: false, message: "Confirmation email failed; booking rolled back" } };
    }
  }

  return { ok: true, statusCode: 200, body: { ok: true } };
}
