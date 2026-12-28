// Start's default server entry, plus what server.mjs puts in front of everything, static assets included: the security
// headers, the canonical-path door, the private-preview PIN gate and the edge helpers (body limit, redirect, asset caching, gzip). Refuses to start without a usable BETTER_AUTH_SECRET, or in production without an https APP_URL, or with demo members left and no SITE_PIN.
import handler, { createServerEntry } from "@tanstack/react-start/server-entry";
import { authSecret, checkProductionEnv } from "@/server/secret";
import { getDb } from "@/server/db";
import { checkDemoBeforeLaunch } from "@/server/demo-seed";
import { grantListedAdmins } from "@/server/admin-emails";
import { startOutbox } from "@/server/outbox";
import { startAutomations } from "@/features/automations/engine.server";
import { startPush } from "@/server/push";
import { startBillingJobs } from "@/features/billing/jobs.server";
import { startOneOffWork } from "@/features/one-off/purposes.server";
import { startTicketSweep } from "@/features/tickets/sweep.server";
import { startTrialSweep } from "@/features/admin/billing-actions.server";
import { startBillingSweep } from "@/features/billing/sweep.server";
import { startUnverifiedPurge } from "@/server/purge-unverified";
import { startStatsPrune } from "@/features/leads/leads.server";
import { startBellPrune } from "@/features/notifications/bell.server";
import { startNotificationSweep } from "@/features/notifications/summaries.server";
import { startWaitlistPurge } from "@/features/cal/cal.server";
import { startEventMirror } from "@/features/cal/notion-mirror.server";
import { startWeeklyEmail } from "@/features/weekly/weekly-email.server";
import { startGmailSync } from "@/features/mail/sync.server";
import { startMessagesSync } from "@/features/messages/sync.server";

// Also in front of everything: the assistant's tools route answers this machine only.
export { hostOnly } from "@/server/host-only";
export { withSecurityHeaders } from "@/app/security-headers";
export { canonicalPath } from "@/server/canonical";
export { pinGate } from "@/server/site-pin";
export { legacyRedirect, oldHostRedirect } from "@/server/old-host";
export { MAX_BODY, bodyLimit, compressResponse, tooLargeResponse, withBodyLimit, renamedPageRedirect, trailingSlashRedirect, withAppFiles, withAssetCaching, withTextCharset } from "@/server/edge";

// Fail at startup, not on the first sign-in.
authSecret();
checkProductionEnv();
checkDemoBeforeLaunch(getDb());
// The confirmed accounts on ADMIN_EMAILS get the admin role; one made later gets it at her next sign-in (auth.server.ts).
{
  const granted = grantListedAdmins(getDb());
  if (granted) console.info(`[admins] ${granted} account(s) on ADMIN_EMAILS made admins`);
}
// The one outbox worker of this process (audit section 4.4): what is due goes out, a restart's unfinished send is taken back.
startOutbox(getDb());
// Email automations' worker (admin, /admin/automations): each minute, the due runs of automations that are on take their
// next steps, their emails handed to the outbox above through notify().
startAutomations(getDb());
// Browser push's worker (TWCN-19): what notify() queued goes out outside quiet hours; only while the VAPID_* settings are set.
startPush(getDb());
// Membership payments' calls to Stripe, queued by decisions and webhooks; only while PAYMENTS_ENABLED.
startBillingJobs(getDb());
// One-off payments: a paid ticket's Cal seat, or a ticket's or headshot's refund (SYE-79, SYE-86); only while PAYMENTS_ENABLED.
startOneOffWork(getDb());
// A ticket's buyer name and address go 30 days after its event (SYE-79), daily; always, so turning payments off keeps none.
startTicketSweep(getDb());
// Accounts never confirmed are removed after 30 days, at start and daily (audit A-09, question 36).
startUnverifiedPurge(getDb());
// Business profile stats are kept 400 days, pruned at start and daily (SYE-78), whether or not her page is visited.
startStatsPrune(getDb());
// The bell's notifications go 90 days after they were written, at start and daily (TWCN-19).
startBellPrune(getDb());
// Event reminders, the daily and weekly summaries and the admins' morning summary, from 09:00 New York, hourly; only while NOTIFY_NEW is "on" (TWCN-19).
startNotificationSweep(getDb());
// Waitlists go 30 days after their event (audit A-22, task E-18, question 36).
startWaitlistPurge(getDb());
// The club's Notion events calendar mirrors the site's events, one way (cal-events.md "Notion events mirror"): what a save
// or cancel stored goes out after it commits, retried with a pause; only while NOTION_API_KEY and NOTION_EVENTS_SOURCE are both set.
startEventMirror(getDb());
// Business trial months end when they are over, hourly (payments B7b, SYE-75); always, so one given before payments were turned off still ends.
startTrialSweep(getDb());
// Renewal reminders 14 days out (only while PAYMENTS_ENABLED) and Stripe events kept 90 days, at start and daily (payments B6).
startBillingSweep(getDb());
// The weekly question's Monday email, only while WEEKLY_EMAIL is "on" (migration 0051): the sweep looks hourly.
startWeeklyEmail(getDb());
// Admin Mail's look at Nataša's Gmail, every minute, only while the GMAIL_* settings are set and Gmail is connected; with
// none set, whatever a past connection kept is dropped (design TWCN-17 §4).
startGmailSync(getDb());
// Private messages' worker (docs/agents/messages.md): each minute the inactive list goes to the messages service and its
// unread notices are told; each hour the accounts gone are erased there. Only while MESSAGES_URL and MESSAGES_SECRET are set.
startMessagesSync(getDb());

export default createServerEntry({ fetch: (request) => handler.fetch(request) });
