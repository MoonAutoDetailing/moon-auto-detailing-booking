import { sendBookingEmail } from "../../api/_sendEmail.js";

// Email to a team member when the owner changes their hourly pay rate:
// a congratulations email for a raise, a respectful notice for a decrease.

const BASE = () => (process.env.PUBLIC_BASE_URL || "https://moonautodetailingbooking.com").replace(/\/$/, "");
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "$" + Number(n).toFixed(2);

/** "raise" | "decrease" | null (no email: unchanged, or the old/new rate is blank). */
export function payRateChangeKind(oldRate, newRate) {
  if (oldRate == null || newRate == null || oldRate === "" || newRate === "") return null;
  const a = Math.round(Number(oldRate) * 100);
  const b = Math.round(Number(newRate) * 100);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return null;
  return b > a ? "raise" : "decrease";
}

export function renderPayRateEmail(staff, oldRate, newRate) {
  const kind = payRateChangeKind(oldRate, newRate);
  if (!kind) return null;
  const first = esc(staff.full_name?.split(" ")[0] || "there");
  const diff = money(Math.abs(Number(newRate) - Number(oldRate)));
  const rateLine = `<p style="font-size:15px;background:#f3f7fb;border-radius:8px;padding:12px;">
      Previous rate: <strong>${money(oldRate)}/hr</strong><br>
      New rate: <strong>${money(newRate)}/hr</strong></p>`;

  const body = kind === "raise"
    ? `<p style="font-size:15px;">Hi ${first},</p>
       <p style="font-size:15px;"><strong>Congratulations — you got a raise of ${diff}/hr!</strong> Thank you for your hard work and the care you put into every vehicle.</p>
       ${rateLine}
       <p style="font-size:15px;">Your new rate is now in effect and will show on your pay in the crew app.</p>`
    : `<p style="font-size:15px;">Hi ${first},</p>
       <p style="font-size:15px;">This is to let you know your hourly pay rate has been lowered by ${diff}/hr.</p>
       ${rateLine}
       <p style="font-size:15px;">The new rate is now in effect and will show on your pay in the crew app. If you have any questions, please reach out to Darren.</p>`;

  return {
    kind,
    subject: kind === "raise" ? `Congratulations — you got a raise of ${diff}/hr!` : "An update to your pay rate",
    html: `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#1b2430;">
    <h2 style="color:#4f95cf;margin:0 0 12px;">${kind === "raise" ? "You got a raise!" : "Pay rate update"}</h2>
    ${body}
    <p style="margin:20px 0 0;"><a href="${BASE()}/staff.html" style="background:#4f95cf;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold;">Open the crew app</a></p>
    <p style="color:#7a8696;font-size:12px;margin-top:18px;">Moon Auto Detailing · team</p>
  </div>`,
  };
}

/** @returns {Promise<{ success: boolean, kind?: string, skipped?: string, error?: unknown }>} */
export async function sendPayRateChangeEmail(staff, oldRate, newRate, send = sendBookingEmail) {
  const rendered = renderPayRateEmail(staff, oldRate, newRate);
  if (!rendered) return { success: false, skipped: "no_change" };
  if (!String(staff.email || "").trim()) return { success: false, skipped: "no_email", kind: rendered.kind };
  const result = await send({ to: staff.email, subject: rendered.subject, html: rendered.html });
  return { ...result, kind: rendered.kind };
}
