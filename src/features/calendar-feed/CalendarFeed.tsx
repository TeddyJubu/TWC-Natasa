import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, ButtonAnchor, CopyButton, Field, FormAlert, Input, LoadError } from "@/ui";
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
  const inputId = React.useId();
  const url = mint.data?.url;
  const on = state.data?.on === true;

  const renew = async () => {
    if (on && !(await askConfirm("Get a new link? Your old link stops working at once, so every calendar subscribed to it stops updating.", "Get a new link"))) return;
    off.reset(); mint.mutate();
  };
  const turnOff = async () => {
    if (!(await askConfirm("Turn off your calendar link? It stops working at once, and members’ events stop updating in every calendar subscribed to it.", "Turn off", true))) return;
    mint.reset(); off.mutate();
  };

  return (
    <div className="flex flex-col gap-4 text-[14px]/[1.55] text-ink">
      <p className="max-w-[68ch]">
        Public and members-only events, kept up to date as your app refreshes. <strong>Anyone with this link can see members’ events</strong>,
        so keep it to yourself. Google may take up to a day to show a change; Apple and Outlook usually check more often.
      </p>
      {state.isError && <LoadError message="We couldn’t check your calendar link." onRetry={() => state.refetch()} />}
      {(mint.isError || off.isError) && <FormAlert>{errorMessage(mint.error ?? off.error)}</FormAlert>}
      {url ? (
        <div className="flex flex-col gap-3">
          <Field id={inputId} label="Your private link — shown once, so add it now">
            {(p) => (
              <div className="flex gap-2">
                <Input {...p} locked value={url} className="min-w-0 flex-1" onFocus={(e) => e.currentTarget.select()} />
                <CopyButton key={url} value={url}>Copy</CopyButton>
              </div>
            )}
          </Field>
          <div className="flex flex-wrap gap-3">
            <ButtonAnchor href={subscribeLinks(url).google} newTab>Google Calendar</ButtonAnchor>
            <ButtonAnchor variant="outline" size="compact" href={subscribeLinks(url).webcal}>Apple or Outlook</ButtonAnchor>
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
            <Button busy={mint.isPending} busyLabel="Making your link…" disabled={off.isPending} onClick={() => void renew()}>
              Subscribe to the members’ calendar
            </Button>
          ) : (
            <>
              <Button variant="outline" size="compact" busy={mint.isPending} busyLabel="Making a new link…" disabled={off.isPending} onClick={() => void renew()}>Get a new link</Button>
              <Button variant="outline" size="compact" busy={off.isPending} busyLabel="Turning off…" disabled={mint.isPending} onClick={() => void turnOff()}>Turn off</Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
