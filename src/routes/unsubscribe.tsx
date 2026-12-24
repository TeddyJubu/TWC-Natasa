import * as React from "react";
import { NeedsScript } from "@/app/layout/NeedsScript";
import { Link, createFileRoute } from "@tanstack/react-router";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { postApi } from "@/app/api";
import { Refusal } from "@/app/refusal";
import { previewOn } from "@/app/site-preview";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { DEFAULTS, isGroup } from "@/features/notifications/catalogue";
import { Button, FormAlert, Loading } from "@/ui";

// The link under an optional email (TWCN-19): it turns off that one group's emails for the account it names, signed
// out too. Its token is in the fragment, so it reaches no log; opening the page changes nothing (a mail scanner opens
// links), the button does. Mail providers use the List-Unsubscribe header's address instead, which acts at once.
export const Route = createFileRoute("/unsubscribe")({
  head: () => ({
    meta: [
      { title: "Stop these emails — The Women’s Collective" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: UnsubscribePage,
});

/** `dead`: the server no longer knows the link (a 404), so the button can't work and goes. */
type State = { at: "ready" } | { at: "sending" } | { at: "done"; label: string } | { at: "failed"; message: string; dead: boolean };

/** The group a link names, read only to word the page (the server checks the link). */
const labelOf = (token: string) => {
  const group = token.split(".")[1];
  return isGroup(group) ? DEFAULTS[group].label : null;
};

function UnsubscribePage() {
  const [token, setToken] = React.useState<string | null>(null);
  const [state, setState] = React.useState<State>({ at: "ready" });
  // The button leaves with the answer: focus goes to "Done." or to the refusal (MEM-1).
  const land = useFocusLanding();
  const answer = React.useRef<HTMLElement>(null);

  React.useEffect(() => {
    const read = () => {
      setToken(new URLSearchParams(window.location.hash.slice(1)).get("t") ?? "");
      setState({ at: "ready" });
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  const label = token ? labelOf(token) : null;

  async function turnOff() {
    if (!token || state.at === "sending") return;
    setState({ at: "sending" });
    try {
      const done = await postApi<{ label: string }>("/api/unsubscribe", { t: token });
      land(() => answer.current);
      setState({ at: "done", label: done.label });
    } catch (error) {
      const dead = error instanceof Refusal && error.status === 404;
      if (dead) land(() => answer.current);
      setState({ at: "failed", message: error instanceof Refusal ? error.message : "Something went wrong. Please try again.", dead });
    }
  }

  return (
    <AppPage trail={false}>
      <AppNav bare />
      <main id="main" tabIndex={-1} className="twc-sec flex max-w-[640px] flex-col gap-6 outline-none">
        <span className="twc-eyebrow">Email</span>
        <h1 className="twc-h2">Stop these emails</h1>
        {token === null && <><Loading className="air-wait">Opening your link…</Loading><NeedsScript /></>}
        {token !== null && !label && <FormAlert>This link isn’t complete. Open it again from your email.</FormAlert>}
        {label && state.at !== "done" && (
          <>
            <p>We’ll stop emailing you about ‘<b>{label}</b>’ emails. Everything else stays as it is.</p>
            {state.at === "failed" && (
              <FormAlert ref={answer as React.Ref<HTMLDivElement>} tabIndex={-1}>{state.message}</FormAlert>
            )}
            {!(state.at === "failed" && state.dead) && (
              <Button busy={state.at === "sending"} busyLabel="Turning off…" className="w-fit" onClick={() => void turnOff()}>
                Turn these emails off
              </Button>
            )}
          </>
        )}
        {state.at === "done" && (
          <div role="status" className="flex flex-col gap-3">
            <p ref={answer as React.Ref<HTMLParagraphElement>} tabIndex={-1} className="font-display text-[28px] font-extrabold leading-none [font-stretch:75%]">Done.</p>
            <p>We won’t email you about ‘{state.label}’ emails any more.</p>
          </div>
        )}
        <Link to="/account/notifications" reloadDocument={previewOn()} className="twc-inlink twc-hit w-fit">Choose what we email you</Link>
      </main>
      <AppFooter bare />
    </AppPage>
  );
}
