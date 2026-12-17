import { isCycleAutomationEnabled } from "../_subscriptions/flags.js";
import { todayNY } from "../_subscriptions/lifecycle.js";
import { runSendReminders } from "../_subscriptions/cycleJobs.js";
import { sendCycleReminder1EmailCore } from "../../lib/email/sendCycleReminder1Email.js";
import { sendCycleReminder2EmailCore } from "../../lib/email/sendCycleReminder2Email.js";
import { isCronRequest } from "../_cronAuth.js";
import { getServiceClient } from "../_supabase.js";

// Reminds members with an open, unbooked cycle 3 days and 1 day before the window closes.
export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  if (!isCronRequest(req)) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  if (!isCycleAutomationEnabled()) {
    console.log("[CYCLE_AUTOMATION] paused; skipping cron-send-subscription-reminders");
    return res.status(200).json({ ok: true, paused: true });
  }

  try {
    const sb = getServiceClient();
    const today = todayNY();
    const result = await runSendReminders({ sb, today, send: { reminder1: sendCycleReminder1EmailCore, reminder2: sendCycleReminder2EmailCore } });
    console.log("[SUBSCRIPTION_REMINDERS]", { today, ...result });
    return res.status(200).json({ ok: true, today, ...result });
  } catch (err) {
    console.error("cron-send-subscription-reminders error:", err);
    return res.status(500).json({ error: "Internal error" });
  }
}
