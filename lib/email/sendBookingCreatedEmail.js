import { sendBookingEmail } from "../../api/_sendEmail.js";
import { formatBookingTimeRange } from "../time/formatBookingTime.js";
import { formatServiceName, pricingBlockHtml, esc } from "./_shared.js";
import { getServiceClient } from "../../api/_supabase.js";

export async function sendBookingCreatedEmailCore(bookingId) {
  const supabase = getServiceClient();

  const { data: booking, error } = await supabase
    .from("bookings")
    .select(`
      id,
      status,
      scheduled_start,
      scheduled_end,
      service_address,
      manage_token,
      base_price,
      travel_fee,
      total_price,
      discount_code,
      discount_percent,
      discount_amount,
      booking_add_ons(name,pricing_type,quantity,sections,price,starting_price),
      customers(full_name,email),
      vehicles(vehicle_make,vehicle_model,vehicle_year),
      service_variant:service_variants(
        price,
        service:services(category,level)
      )
    `)
    .eq("id", bookingId)
    .single();

  if (error || !booking) {
    throw new Error("Booking lookup failed for created email");
  }

  const timeRange = formatBookingTimeRange(booking.scheduled_start, booking.scheduled_end);
  const serviceLabel = formatServiceName(booking);
  const pricingHtml = pricingBlockHtml({
    serviceLabel,
    price: booking.service_variant?.price ?? null,
    basePrice: booking.base_price ?? null,
    travelFee: booking.travel_fee ?? null,
    totalPrice: booking.total_price ?? null,
    discountCode: booking.discount_code ?? null,
    discountPercent: booking.discount_percent ?? null,
    discountAmount: booking.discount_amount ?? null,
    addOns: booking.booking_add_ons ?? null
  });
  const vehicleText = booking.vehicles
    ? `${esc(booking.vehicles.vehicle_year ?? "")} ${esc(booking.vehicles.vehicle_make ?? "")} ${esc(booking.vehicles.vehicle_model ?? "")}`.trim() || "—"
    : "—";

  const emailResult = await sendBookingEmail({
    to: booking.customers?.email,
    subject: "Moon Auto Detailing — Booking Request Received",
    html: `
        <h2>We received your booking request</h2>
        <p>Hi ${esc((booking.customers?.full_name || "").split(" ")[0] || "there")},</p>
        <p>Your detailing request has been received and is awaiting confirmation.</p>

        <p><b>Appointment Time:</b> ${timeRange}</p>
        <p><b>Address:</b> ${esc(booking.service_address ?? "—")}</p>
        <p><b>Service:</b> ${esc(serviceLabel)}</p>
        <p><b>Vehicle:</b> ${vehicleText}</p>

        ${pricingHtml}

        <p>We will confirm your appointment shortly.</p>
      `
  });
  if (!emailResult?.success) {
    throw new Error(emailResult?.error ?? "Email send failed");
  }
  console.log("[EMAIL] type=booking-created booking_id=" + bookingId + " status=success" + (emailResult.id ? " id=" + emailResult.id : ""));
  return emailResult;
}
