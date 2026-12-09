import * as React from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { postApi } from "@/app/api";
import { Refusal } from "@/app/refusal";
import { DEFAULTS, isGroup } from "@/features/notifications/catalogue";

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

type State = { at: "ready" } | { at: "sending" } | { at: "done"; label: string } | { at: "failed"; message: string };

/** The group a link names, read only to word the page (the server checks the link). */
const labelOf = (token: string) => {
  const group = token.split(".")[1];
  return isGroup(group) ? DEFAULTS[group].label : null;
};

function UnsubscribePage() {
  const [token, setToken] = React.useState<string | null>(null);
  const [state, setState] = React.useState<State>({ at: "ready" });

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
      setState({ at: "done", label: done.label });
    } catch (error) {
      setState({ at: "failed", message: error instanceof Refusal ? error.message : "Something went wrong. Please try again." });
    }
  }

  return (
    <AppPage trail={false}>
      <AppNav />
      <main id="main" tabIndex={-1} className="twc-sec flex max-w-[640px] flex-col gap-6 outline-none">
        <span className="twc-eyebrow">Email</span>
        <h1 className="twc-h2">Stop these emails</h1>
        {token === null && <p role="status">Opening your link…</p>}
        {token !== null && !label && <p role="alert" className="twc-notice twc-notice--danger">This link isn’t complete. Open it again from your email.</p>}
        {label && state.at !== "done" && (
          <>
            <p>We’ll stop emailing you about <b>{label}</b>. Everything else stays as it is.</p>
            {state.at === "failed" && <p role="alert" className="twc-notice twc-notice--danger">{state.message}</p>}
            <button type="button" className="twc-btn w-fit" disabled={state.at === "sending"} onClick={() => void turnOff()}>
              {state.at === "sending" ? "Turning off…" : "Turn these emails off"}
            </button>
          </>
        )}
        {state.at === "done" && (
          <div role="status" className="flex flex-col gap-3">
            <p className="font-display text-[28px] font-extrabold leading-none [font-stretch:75%]">Done.</p>
            <p>We won’t email you about {state.label} any more.</p>
          </div>
        )}
        <Link to="/account/notifications" className="twc-link w-fit">Choose what we email you</Link>
      </main>
      <AppFooter />
    </AppPage>
  );
}
