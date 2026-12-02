import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { fieldClass, mainButton, secondaryButton } from "@/app/layout/app-classes";
import { InlineError } from "@/app/layout/app-ui";
import { askConfirm } from "@/app/layout/confirm";
import { errorMessage } from "@/features/account/helpers";
import { calendarFeedQuery, subscribeLinks, useMintCalendarFeed, useTurnOffCalendarFeed } from "./queries";

const formatDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

/**
 * "Subscribe to the members' calendar" on /account and /calendar, for approved members and admins: mints her private
 * feed link and shows it once (only its hash is kept), with Google and Apple or Outlook buttons; "Get a new link"
 * replaces it and "Turn off" deletes it, each after askConfirm.
 */
export function CalendarFeed({ userId }: { userId: string }) {
  const state = useQuery(calendarFeedQuery(userId));
  const mint = useMintCalendarFeed(userId);
  const off = useTurnOffCalendarFeed(userId);
  const [copied, setCopied] = React.useState(false);
  const inputId = React.useId();
  const busy = mint.isPending || off.isPending;
  const url = mint.data?.url;
  const on = state.data?.on === true;

  const renew = async () => {
    if (on && !(await askConfirm("Get a new link? Your old link stops working at once, so every calendar subscribed to it stops updating.", "Get a new link"))) return;
    setCopied(false); off.reset(); mint.mutate();
  };
  const turnOff = async () => {
    if (!(await askConfirm("Turn off your calendar link? It stops working at once, and members’ events stop updating in every calendar subscribed to it.", "Turn off", true))) return;
    setCopied(false); mint.reset(); off.mutate();
  };
  const copy = (value: string) => navigator.clipboard?.writeText(value).then(() => setCopied(true), () => setCopied(false));

  return (
    <div className="flex flex-col gap-4 text-[14px]/[1.55] text-ink">
      <p className="max-w-[68ch]">
        Public and members-only events, kept up to date as your app refreshes. <strong>Anyone with this link can see members’ events</strong>,
        so keep it to yourself. Google may take up to a day to show a change; Apple and Outlook usually check more often.
      </p>
      {state.isError && <InlineError message="We couldn’t check your calendar link." onRetry={() => void state.refetch()} />}
      {(mint.isError || off.isError) && <p role="alert" className="text-sm text-danger">{errorMessage(mint.error ?? off.error)}</p>}
      {url ? (
        <div className="flex flex-col gap-3">
          <label htmlFor={inputId} className="air-lbl mb-0">Your private link — shown once, so add it now</label>
          <div className="flex gap-2">
            <input id={inputId} readOnly value={url} className={cn(fieldClass, "min-w-0 flex-1")} onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className={secondaryButton} onClick={() => void copy(url)}>Copy</button>
          </div>
          {copied && <p role="status" className="text-[13px] text-app-muted">Copied</p>}
          <div className="flex flex-wrap gap-3">
            <a className={mainButton} href={subscribeLinks(url).google} target="_blank" rel="noopener noreferrer">
              Google Calendar<span className="sr-only"> (opens in a new tab)</span>
            </a>
            <a className={secondaryButton} href={subscribeLinks(url).webcal}>Apple or Outlook</a>
          </div>
        </div>
      ) : on ? (
        <p className="text-[13px] text-app-muted">
          Your link is on{state.data?.since ? ` (since ${formatDay(state.data.since)})` : ""}. We show it only once: to add it to another app, get a new link.
        </p>
      ) : null}
      {state.isSuccess && (
        <div className="flex flex-wrap gap-3">
          {!on && !url ? (
            <button type="button" className={mainButton} disabled={busy} aria-busy={mint.isPending || undefined} onClick={() => void renew()}>
              Subscribe to the members’ calendar
            </button>
          ) : (
            <>
              <button type="button" className={secondaryButton} disabled={busy} aria-busy={mint.isPending || undefined} onClick={() => void renew()}>Get a new link</button>
              <button type="button" className={secondaryButton} disabled={busy} aria-busy={off.isPending || undefined} onClick={() => void turnOff()}>Turn off</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
