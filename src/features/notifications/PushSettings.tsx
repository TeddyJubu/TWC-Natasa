// Account → Notifications' browser push (TWCN-19, PR 4; docs/agents/notifications.md): turning notifications on or off
// on this device, the iPhone's Add to Home Screen step and her devices with a remove button (`PushSettings`), and,
// once this device is on, a "Notify my devices" box per group beside its bell box (`PushBox`). Drawn only while the
// server has push on (its public key) and she is in; nothing otherwise.
import * as React from "react";
import { keepPreviousData, queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Checkbox, FieldError, FormAlert } from "@/ui";
import { errorMessage } from "@/features/account/helpers";
import type { Group } from "./catalogue";
import { pushBlocked, pushSupported, currentSubscription } from "./push-client";
import { PushDriverContext } from "./push-driver";
import { pushQuery, useRemovePush, useSetPushPref, useSubscribePush, type PushDevice } from "./queries";

type Here = "unsupported" | "blocked" | "off" | "on";

/**
 * Whether this browser is one of her devices: asked of the browser, never the server, again whenever her list changes.
 * Kept in the query cache so the push section and every group's box read the same answer.
 */
const hereQuery = (key: string, devices: PushDevice[]) => queryOptions({
  queryKey: ["notifications", "push", "here", key, devices.map((d) => d.endpoint)],
  queryFn: async (): Promise<{ here: Here; endpoint: string | null }> => {
    if (!pushSupported()) return { here: "unsupported", endpoint: null };
    const sub = await currentSubscription(key).catch(() => null);
    const on = !!sub && devices.some((d) => d.endpoint === sub.endpoint);
    return { here: on ? "on" : pushBlocked() ? "blocked" : "off", endpoint: sub?.endpoint ?? null };
  },
  staleTime: Infinity,
  retry: false,
  placeholderData: keepPreviousData,
});

/** Her push view and this browser's standing in it; `here` is undefined while push is off or still being asked. */
function usePushHere() {
  const view = useQuery(pushQuery);
  const key = view.data?.publicKey ?? null;
  const here = useQuery({ ...hereQuery(key ?? "", view.data?.devices ?? []), ...(key && view.data ? {} : { enabled: false }) });
  return { view, key, here: key ? here.data?.here : undefined, endpoint: here.data?.endpoint ?? null };
}

const added = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** A group's push choice, beside its bell box: only once this device is on, and only for a group that pushes. */
export function PushBox({ group, describedBy }: { group: Group; describedBy: string }) {
  const { view, here } = usePushHere();
  const set = useSetPushPref();
  const row = here === "on" ? [...(view.data?.groups ?? []), ...(view.data?.adminGroups ?? [])].find((g) => g.group === group) : undefined;
  if (!row) return null;
  const on = set.isPending && set.variables ? set.variables.push : row.push;
  return (
    <>
      <Checkbox compact label="Notify my devices" aria-describedby={describedBy} checked={on} disabled={set.isPending} onChange={(e) => { set.reset(); set.mutate({ group, push: e.target.checked }); }} />
      <FieldError>{set.isError && errorMessage(set.error)}</FieldError>
    </>
  );
}

export function PushSettings() {
  const driver = React.useContext(PushDriverContext);
  const { view, key, here, endpoint } = usePushHere();
  const qc = useQueryClient();
  const subscribe = useSubscribePush();
  const remove = useRemovePush();
  const [working, setWorking] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [removing, setRemoving] = React.useState<number | null>(null);
  if (!key || !view.data) return null;
  const v = view.data;
  const busy = working || subscribe.isPending || remove.isPending;
  const error = problem ?? (subscribe.isError ? errorMessage(subscribe.error) : remove.isError ? errorMessage(remove.error) : null);
  const recheck = () => qc.invalidateQueries({ queryKey: ["notifications", "push", "here"] });

  const turnOn = async () => {
    setProblem(null);
    subscribe.reset();
    setWorking(true);
    try {
      const made = await driver.turnOn(key);
      if (made === "denied") {
        setProblem("Your browser didn’t allow notifications for this site.");
        void recheck();
        return;
      }
      subscribe.mutate(made);
    } catch {
      setProblem("This browser couldn’t turn notifications on. Please try again.");
    } finally {
      setWorking(false);
    }
  };

  const turnOff = async () => {
    setProblem(null);
    setRemoving(null);
    remove.reset();
    setWorking(true);
    try {
      const gone = (await driver.turnOff()) ?? endpoint;
      if (gone) remove.mutate({ endpoint: gone });
      else void recheck();
    } catch {
      setProblem("This browser couldn’t turn notifications off. Please try again.");
    } finally {
      setWorking(false);
    }
  };

  const forget = async (id: number, itsEndpoint: string) => {
    setProblem(null);
    remove.reset();
    if (itsEndpoint === endpoint && here === "on") await driver.turnOff().catch(() => null);
    remove.mutate({ id });
  };

  return (
    <section aria-labelledby="notify-push" className="flex flex-col gap-3">
      <h2 id="notify-push" className="air-lbl">Notifications on this device</h2>
      <p>A short note on this phone or computer when something comes in. It never shows a name or a message, only that there’s something new, and nothing arrives between 9 pm and 8 am New York time. Once it’s on, choose above which groups notify your devices.</p>
      <p>On an iPhone or iPad, add this site to your Home Screen first: tap Share, then Add to Home Screen, open the site from your Home Screen and turn notifications on there. It needs iOS 16.4 or later.</p>
      {here === "unsupported" && <p>This browser can’t show notifications from a website.</p>}
      {here === "blocked" && <p>Notifications are blocked for this site. Allow them in your browser’s settings, then come back here.</p>}
      {/* The one pressed turns while the browser and the server answer; a device's Remove waits for it. */}
      {here === "off" && <div><Button busy={working || subscribe.isPending} disabled={remove.isPending} busyLabel="Turning on…" onClick={() => void turnOn()}>Turn on notifications on this device</Button></div>}
      {here === "on" && <div><Button variant="outline" busy={working || (remove.isPending && removing === null)} disabled={remove.isPending && removing !== null} busyLabel="Turning off…" onClick={() => void turnOff()}>Turn off on this device</Button></div>}
      {error && <FormAlert>{error}</FormAlert>}
      {v.devices.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="font-medium text-ink">Your devices</h3>
          <ul className="air-rule">
            {v.devices.map((d) => (
              <li key={d.id} className="air-mrow flex flex-wrap items-center justify-between gap-3">
                <span className="flex flex-col gap-1">
                  <span className="font-medium text-ink">{d.label}{d.endpoint === endpoint && here === "on" ? " (this device)" : ""}</span>
                  <span className="text-sm">Turned on {added(d.createdAt)}</span>
                </span>
                <Button variant="outline" size="compact" disabled={busy && !(remove.isPending && removing === d.id)} busy={remove.isPending && removing === d.id} busyLabel="Removing…" aria-label={`Remove ${d.label}`} onClick={() => { setRemoving(d.id); void forget(d.id, d.endpoint); }}>Remove</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
