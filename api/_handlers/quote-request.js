import { rateLimit } from "../_rateLimit.js";
import { sendBookingEmail } from "../_sendEmail.js";

// Paint Correction quote form on the marketing site (/paint-correction). Emails the request to
// Darren; nothing is stored. Spam checks: a hidden "website" field that people never fill in,
// a minimum time on the page (sent by the page script as "t", in ms), and a per-IP rate limit.

const ADMIN_EMAIL = "moonautodetailing@gmail.com";
const MIN_MS = 3000;

function clean(value, max) {
  if (value == null) return "";
  return String(value).replace(/\r\n/g, "\n").trim().slice(0, max);
}
function oneLine(s) {
  return String(s).replace(/[\r\n]+/g, " ");
}
function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function reply(req, res, status, ok, message) {
  const wantsJson = String(req.headers?.accept || "").includes("application/json") || String(req.headers?.["content-type"] || "").includes("application/json");
  if (wantsJson) return res.status(status).json({ ok, message });
  // Form posted without JavaScript: answer with a small page.
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  return res.status(status).send(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Moon Auto Detailing</title></head><body style="font-family:sans-serif;max-width:560px;margin:60px auto;padding:0 24px;text-align:center"><p>${escapeHtml(message)}</p><p><a href="/paint-correction">Back to Paint Correction</a></p></body></html>`);
}

/** POST: { name, email, phone, address, preferred, details, website (must be empty), t } */
export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }

  const body = req.body && typeof req.body === "object" ? req.body : {};
  const thanks = "Thank you for your inquiry! We will get back to you within 48 hours.";

  // Bots: pretend it worked so they don't retry, but send nothing.
  if (clean(body.website, 200)) return reply(req, res, 200, true, thanks);
  const t = Number(body.t);
  if (body.t !== undefined && body.t !== "" && (!Number.isFinite(t) || t < MIN_MS)) return reply(req, res, 200, true, thanks);

  const rl = await rateLimit(req, { key: "quote-request", limit: 5, windowMs: 60 * 60 * 1000 });
  if (!rl.allowed) {
    res.setHeader("Retry-After", String(rl.retryAfterSeconds));
    return reply(req, res, 429, false, "Too many messages. Please try again later or call (518) 496-3691.");
  }

  const q = {
    name: clean(body.name, 120),
    email: clean(body.email, 200),
    phone: clean(body.phone, 40),
    address: clean(body.address, 300),
    preferred: clean(body.preferred, 300),
    details: clean(body.details, 3000)
  };
  if (!q.name || !q.email || !q.phone || !q.address || !q.preferred || !q.details) {
    return reply(req, res, 400, false, "Please fill in every field.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q.email)) {
    return reply(req, res, 400, false, "Please enter a valid email address.");
  }

  const nl = (s) => escapeHtml(s).replace(/\n/g, "<br/>");
  const result = await sendBookingEmail({
    to: ADMIN_EMAIL,
    subject: `Paint correction quote request: ${oneLine(q.name).slice(0, 80)}`,
    html: `
      <p><strong>New quote request from the Paint Correction page.</strong></p>
      <p>Name: ${escapeHtml(q.name)}<br/>Email: ${escapeHtml(q.email)}<br/>Phone: ${escapeHtml(q.phone)}</p>
      <p>Address: ${nl(q.address)}</p>
      <p>Preferred date and time of service: ${nl(q.preferred)}</p>
      <p>Vehicle size and important service details:<br/>${nl(q.details)}</p>
    `
  });
  if (!result.success) {
    console.error("[EMAIL] type=quote-request status=failure", result.error);
    return reply(req, res, 502, false, "Sorry, your message could not be sent. Please call (518) 496-3691.");
  }
  return reply(req, res, 200, true, thanks);
}
