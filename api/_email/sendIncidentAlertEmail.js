import { sendBookingEmail } from "../_sendEmail.js";
import { getPublicBaseUrl } from "./_shared.js";

// "A report was filed" alert for the owner and the reporter's manager. Email isn't private
// enough for the report itself, so it carries no names, place, details or photos.
export function renderIncidentAlert({ number, injury }) {
  const subject = injury ? `Injury reported: incident #${number}` : `Incident report #${number} filed`;
  return {
    subject,
    html: `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#1b2430;">
    <h2 style="color:#4f95cf;margin:0 0 12px;">${subject}</h2>
    <p style="font-size:15px;">${injury ? "Someone was hurt or exposed. Read the report now: some official reports are due within hours." : "The crew filed an incident report. Please read it today."}</p>
    <p style="font-size:15px;">Sign in and open <strong>Incidents</strong> to read it.</p>
    <p style="margin:20px 0 0;"><a href="${getPublicBaseUrl()}/admin.html" style="background:#4f95cf;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold;">Open the admin</a></p>
  </div>`,
  };
}

/** Emails everyone in `recipients`; true when the owner's (or, without one, anyone's) email went out. */
export async function sendIncidentAlert(recipients, incident) {
  const { subject, html } = renderIncidentAlert(incident);
  const results = await Promise.all(recipients.filter((r) => r.email).map(async (r) => {
    const sent = await sendBookingEmail({ to: r.email, subject, html });
    if (!sent?.success) console.error("incident alert failed", { incident: incident.number, error: sent?.error?.message || sent?.error });
    return { role: r.role, ok: !!sent?.success };
  }));
  const owners = results.filter((r) => r.role === "owner");
  return (owners.length ? owners : results).some((r) => r.ok);
}
