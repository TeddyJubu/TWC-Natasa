import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { StatusPage } from "@/app/layout/StatusPages";
import { Icon } from "@/app/layout/twc";
import { handoffState, readHandoffEmail, readHandoffName, readPayLinkEmailed } from "@/features/applications/handoff";
import { applicantQuery } from "@/features/applications/queries";
import { ButtonLink } from "@/ui";

/** /join/thanks: where a sent application lands. `join_` keeps it off /join's page; the PIN leaves it open (pin-open.ts). */
export const Route = createFileRoute("/join_/thanks")({
  head: () => ({ meta: [{ title: "Thank you — The Women’s Collective" }, { name: "robots", content: "noindex" }] }),
  component: JoinThanks,
});

/**
 * What happens after she applies, true facts only: every application is read and answered by email; approval sends
 * the welcome email (admin approve → emailApproval) and opens her card, events and the directory; and the login can be
 * made now (verifying links her application by email). No review time and no price. Back from saving a card (step 5),
 * it says the card is saved only once Stripe's signed event has recorded it, never from the redirect alone. A member
 * already approved (she chose a plan from her billing page) is no applicant: her membership starts from that card now.
 */
const NEXT = [
  "The collective reads every application and replies by email.",
  "Once you’re approved, we send a welcome email, and your member card, events and the members’ directory open to you.",
];
const LOGIN = "You can create your login now, with the email you applied with.";
const LINKED = "Your application is linked to your account, where you can see how it stands.";

function JoinThanks() {
  // Handed on from /join in the history state, never the URL; read after hydration, so the server's HTML matches.
  const [email, setEmail] = React.useState<string>();
  const [name, setName] = React.useState<string>();
  const [emailed, setEmailed] = React.useState(false);
  React.useEffect(() => {
    setEmail(readHandoffEmail());
    setName(readHandoffName());
    setEmailed(readPayLinkEmailed());
  }, []);
  // ?setup=<Checkout session>: back from Stripe's page after step 5 (membership payments slice B3); read after hydration.
  const [setup, setSetup] = React.useState<string>();
  React.useEffect(() => {
    const session = new URLSearchParams(window.location.search).get("setup");
    if (session && /^cs_\w{1,250}$/.test(session)) setSetup(session);
  }, []);
  // Sent from her account: she has a login already, so the last step is her account, never another sign-up.
  const signedIn = !!useQuery(applicantQuery).data;
  const [member, setMember] = React.useState(false);
  if (member) {
    return (
      <StatusPage bare script="signed & sealed" tilt="-rotate-2" title="Your card is saved." intro="You’re already a member, so there’s nothing to wait for. Your billing page shows your plan and when you’re first charged.">
        <ButtonLink to="/account/billing" className="self-start">See your billing <Icon name="arrow" className="twc-arrow" /></ButtonLink>
      </StatusPage>
    );
  }
  return (
    <StatusPage bare script="signed & sealed" tilt="-rotate-2" title="Thank you for applying." intro="We’ve received your application and we’ll be in touch.">
      {setup && <CardStatus session={setup} onMember={setMember} />}
      {emailed && !setup && (
        <p role="status" className="twc-fmono w-full max-w-[62ch]">
          We’ll email you a link to save your card for your plan, with what you’ll pay. Nothing is charged until you’re approved.
        </p>
      )}
      <section aria-labelledby="next-title" className="flex w-full max-w-[62ch] flex-col gap-4">
        <h2 id="next-title" className="twc-label">What happens next</h2>
        <ol className="twc-next">
          {[...NEXT, signedIn ? LINKED : LOGIN].map((step, i) => (
            <li key={step}><span className="twc-index" aria-hidden>{String(i + 1).padStart(2, "0")}</span><p>{step}</p></li>
          ))}
        </ol>
        {signedIn ? (
          <ButtonLink to="/account" className="self-start">Go to your account <Icon name="arrow" className="twc-arrow" /></ButtonLink>
        ) : (
          <ButtonLink to="/auth" search={{ mode: "signup" }} state={handoffState(email, name)} className="self-start">
            Create your login <Icon name="arrow" className="twc-arrow" />
          </ButtonLink>
        )}
      </section>
    </StatusPage>
  );
}

/** Polls the server until Stripe's signed event has recorded the card (a few seconds), then says so. */
function CardStatus({ session, onMember }: { session: string; onMember: (yes: true) => void }) {
  const [status, setStatus] = React.useState<"pending" | "saved" | "unknown" | "slow">("pending");
  React.useEffect(() => {
    let stop = false;
    let tries = 0;
    const ask = async () => {
      try {
        const res = await fetch(`/api/billing/setup-status?session=${encodeURIComponent(session)}`, { cache: "no-store" });
        // Refused (too many checks): ask again after a minute, without counting it as an answer.
        if (!res.ok) return void (!stop && setTimeout(() => void ask(), 60_000));
        const { status: now } = (await res.json()) as { status: "pending" | "saved" | "member" | "unknown" };
        if (stop) return;
        if (now === "member") return onMember(true);
        if (now === "saved") return setStatus("saved");
        if (now === "unknown" && tries > 3) return setStatus("unknown");
      } catch {
        // Asked again below; a page left open never gives up on a slow answer.
      }
      tries += 1;
      if (stop) return;
      if (tries < 40) setTimeout(() => void ask(), 3000);
      else setStatus("slow");
    };
    void ask();
    return () => void (stop = true);
  }, [session, onMember]);
  return (
    <p role="status" className="twc-fmono w-full max-w-[62ch]">
      {status === "saved" ? "Your card is saved. Nothing is charged until you’re approved."
        : status === "slow" ? "Stripe hasn’t confirmed your card yet. If you finished on Stripe’s page, it will be saved soon: you needn’t do it again. If not, use the link in your email."
        : status === "unknown" ? "We couldn’t find that card. If you saved one, it will show here soon; otherwise use the link in your email."
        : "We’re confirming your card…"}
    </p>
  );
}
