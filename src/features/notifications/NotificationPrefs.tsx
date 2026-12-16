// Account → Notifications (TWCN-19; docs/agents/notifications.md): one row per group, read from the server's view of the
// one default table (catalogue.ts) and her choices. Required groups say they are always on and why; the others offer
// their email modes and, where the bell shows them, a "Show on the bell" box, and, once this device has push on, a
// "Notify my devices" box for a group that pushes (PushSettings.tsx). The Monday email's own switch and the newsletter (Beehiiv, its own consent) are shown as they stand.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Checkbox, Chip, FieldError, QueryGate, Select } from "@/ui";
import { errorMessage } from "@/features/account/helpers";
import { viewerQuery } from "@/features/members/queries";
import { MondayEmail } from "@/features/weekly/WeeklyQuestion";
import type { EmailMode } from "./catalogue";
import { PushBox, PushSettings } from "./PushSettings";
import { notificationsQuery, useSetNotificationPref, type GroupView, type NotificationsView } from "./queries";

const MODE_LABEL: Record<EmailMode, string> = { now: "Email at once", daily: "Daily summary email", weekly: "Weekly summary email", off: "No email" };

function GroupRow({ g }: { g: GroupView }) {
  const set = useSetNotificationPref();
  const bell = useSetNotificationPref();
  const id = React.useId();
  const value = set.isPending && set.variables && "email" in set.variables ? set.variables.email : g.email;
  const onBell = bell.isPending && bell.variables && "inApp" in bell.variables ? bell.variables.inApp : g.inApp;
  return (
    <div className="air-mrow air-notify flex flex-wrap items-start justify-between gap-3" data-required={g.required ? "" : undefined}>
      <div className="air-notify-txt flex min-w-0 flex-1 flex-col gap-1">
        <span id={id} className="font-semibold text-ink">{g.label}</span>
        <span className="max-w-[65ch] text-sm font-normal text-app-muted">{g.about}</span>
        {g.required && <span className="max-w-[65ch] text-sm font-normal text-app-muted">{g.required}</span>}
        <FieldError>{set.isError && errorMessage(set.error)}</FieldError>
        <FieldError>{bell.isError && errorMessage(bell.error)}</FieldError>
      </div>
      {g.required ? (
        // An admin's money alerts are always emailed without a club inbox, and her devices are still hers to choose.
        <div className="air-notify-set flex flex-col items-end gap-2"><Chip tone="ok">Always on</Chip><PushBox group={g.group} describedBy={id} /></div>
      ) : (
        <div className="air-notify-set flex flex-col items-end gap-2">
          <Select compact aria-labelledby={id} value={value} disabled={set.isPending} onValueChange={(v) => { set.reset(); set.mutate({ group: g.group, email: v as EmailMode }); }}>
            {g.modes.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
          </Select>
          {onBell !== null && (
            <Checkbox compact label="Show on the bell" aria-describedby={id} checked={onBell} disabled={bell.isPending} onChange={(e) => { bell.reset(); bell.mutate({ group: g.group, inApp: e.target.checked }); }} />
          )}
          <PushBox group={g.group} describedBy={id} />
        </div>
      )}
    </div>
  );
}

const NEWSLETTER = {
  on: "You get the club’s newsletter. To stop it, use the unsubscribe link at the bottom of any issue.",
  off: "You said no to the club’s newsletter, and we don’t send it to you.",
  none: "You aren’t on the club’s newsletter list. It has its own sign-up and consent.",
} as const;

/**
 * Skeleton rows (72px each) as tall as the groups that come, so nothing below moves when they land (SET-01): before she
 * is a member three required groups and the newsletter; a member's six groups, the Monday email and the newsletter; an
 * admin's own groups under those.
 */
const skeletonRows = (viewer: { member?: boolean; admin?: boolean; secondFactor?: unknown } | undefined) =>
  viewer?.admin || viewer?.secondFactor !== undefined ? 19 : viewer?.member ? 11 : 7;

export function NotificationPrefs() {
  const view = useQuery(notificationsQuery);
  // Read already by the page's frame; only sizes the wait.
  const viewer = useQuery(viewerQuery).data;
  return (
    <QueryGate query={view} what="your notification settings" rows={skeletonRows(viewer)} problem={view.isError ? errorMessage(view.error) : undefined}>
      {(v) => <Prefs v={v} />}
    </QueryGate>
  );
}

function Prefs({ v }: { v: NotificationsView }) {
  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="notify-member" className="flex flex-col gap-3">
        <h2 id="notify-member" className="air-lbl">Emails and the bell</h2>
        {!v.member && <p className="max-w-[65ch]">Until you’re a member, we send you only what’s needed for your account and your application.</p>}
        <div className="air-rule">{v.groups.map((g) => <GroupRow key={g.group} g={g} />)}</div>
        {v.member && <MondayEmail />}
      </section>
      <PushSettings />
      {v.admin && (
        <section aria-labelledby="notify-admin" className="flex flex-col gap-3">
          <h2 id="notify-admin" className="air-lbl">As an admin</h2>
          <p className="max-w-[65ch]">{v.admin.clubInbox
            ? "The club inbox gets every admin alert. These are your own copies, off unless you turn them on."
            : "No club inbox is set, so every admin gets these. Money and system alerts can’t be turned off."}</p>
          <div className="air-rule">{v.admin.groups.map((g) => <GroupRow key={g.group} g={g} />)}</div>
        </section>
      )}
      <section aria-labelledby="notify-newsletter" className="flex flex-col gap-3">
        <h2 id="notify-newsletter" className="air-lbl">Newsletter</h2>
        <p className="max-w-[65ch]">{NEWSLETTER[v.newsletter]}</p>
      </section>
    </div>
  );
}
