// Account → Notifications' browser push (TWCN-19, PR 4; docs/agents/notifications.md): turning notifications on or off
// on this device, the iPhone's Add to Home Screen step, her devices with a remove button, and, once this device is on,
// a switch per group. Drawn only while the server has push on (its public key) and she is in; nothing otherwise.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Toggle } from "@/app/layout/app-ui";
import { errorMessage } from "@/features/account/helpers";
import { pushBlocked, pushSupported, currentSubscription, turnOffPush, turnOnPush } from "./push-client";
import { pushQuery, useRemovePush, useSetPushPref, useSubscribePush, type PushGroupView } from "./queries";

type Here = "checking" | "unsupported" | "blocked" | "off" | "on";

const added = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

function GroupSwitch({ g }: { g: PushGroupView }) {
  const set = useSetPushPref();
  const on = set.isPending && set.variables?.group === g.group ? set.variables.push : g.push;
  return (
    <div>
      <Toggle label={g.label} description={on ? "A notification on your devices" : "No notification"} checked={on} disabled={set.isPending}
        onCheckedChange={(push: boolean) => { set.reset(); set.mutate({ group: g.group, push }); }} />
      {set.isError && <p role="alert" className="text-sm text-danger">{errorMessage(set.error)}</p>}
    </div>
  );
}

export function PushSettings() {
  const view = useQuery(pushQuery);
  const subscribe = useSubscribePush();
  const remove = useRemovePush();
  const [here, setHere] = React.useState<Here>("checking");
  const [endpoint, setEndpoint] = React.useState<string | null>(null);
  const [working, setWorking] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const key = view.data?.publicKey ?? null;
  const devices = view.data?.devices;

  React.useEffect(() => {
    if (!key || !devices) return;
    if (!pushSupported()) return setHere("unsupported");
    let live = true;
    void currentSubscription(key).then((sub) => {
      if (!live) return;
      setEndpoint(sub?.endpoint ?? null);
      setHere(sub && devices.some((d) => d.endpoint === sub.endpoint) ? "on" : pushBlocked() ? "blocked" : "off");
    }, () => live && setHere(pushBlocked() ? "blocked" : "off"));
    return () => { live = false; };
  }, [key, devices]);

  if (!key || !view.data) return null;
  const v = view.data;
  const busy = working || subscribe.isPending || remove.isPending;
  const error = problem ?? (subscribe.isError ? errorMessage(subscribe.error) : remove.isError ? errorMessage(remove.error) : null);

  const turnOn = async () => {
    setProblem(null);
    subscribe.reset();
    setWorking(true);
    try {
      const made = await turnOnPush(key);
      if (made === "denied") {
        setHere(pushBlocked() ? "blocked" : "off");
        setProblem("Your browser didn’t allow notifications for this site.");
        return;
      }
      setEndpoint(made.endpoint);
      subscribe.mutate(made);
    } catch {
      setProblem("This browser couldn’t turn notifications on. Please try again.");
    } finally {
      setWorking(false);
    }
  };

  const turnOff = async () => {
    setProblem(null);
    remove.reset();
    setWorking(true);
    try {
      const gone = (await turnOffPush()) ?? endpoint;
      setHere("off");
      if (gone) remove.mutate({ endpoint: gone });
    } catch {
      setProblem("This browser couldn’t turn notifications off. Please try again.");
    } finally {
      setWorking(false);
    }
  };

  const forget = async (id: number, itsEndpoint: string) => {
    setProblem(null);
    remove.reset();
    if (itsEndpoint === endpoint && here === "on") {
      await turnOffPush().catch(() => null);
      setHere("off");
    }
    remove.mutate({ id });
  };

  return (
    <section aria-labelledby="notify-push" className="flex flex-col gap-3">
      <h2 id="notify-push" className="air-lbl">Notifications on this device</h2>
      <p>A short note on this phone or computer when something comes in. It never shows a name or a message, only that there’s something new, and nothing arrives between 9 pm and 8 am New York time.</p>
      <p>On an iPhone or iPad, add this site to your Home Screen first: tap Share, then Add to Home Screen, open the site from your Home Screen and turn notifications on there. It needs iOS 16.4 or later.</p>
      {here === "unsupported" && <p>This browser can’t show notifications from a website.</p>}
      {here === "blocked" && <p>Notifications are blocked for this site. Allow them in your browser’s settings, then come back here.</p>}
      {here === "off" && <div><button type="button" className="air-btn air-btn--navy" disabled={busy} aria-busy={busy || undefined} onClick={() => void turnOn()}>Turn on notifications on this device</button></div>}
      {here === "on" && <div><button type="button" className="air-btn air-btn--line" disabled={busy} aria-busy={busy || undefined} onClick={() => void turnOff()}>Turn off on this device</button></div>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {here === "on" && (v.groups.length > 0 || v.adminGroups.length > 0) && (
        <div className="flex flex-col gap-2">
          <h3 className="font-medium text-ink">What we notify you about</h3>
          <div className="air-rule">{[...v.groups, ...v.adminGroups].map((g) => <GroupSwitch key={g.group} g={g} />)}</div>
        </div>
      )}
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
                <button type="button" className="air-btn air-btn--line air-btn--sm" disabled={busy} aria-label={`Remove ${d.label}`} onClick={() => void forget(d.id, d.endpoint)}>Remove</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
