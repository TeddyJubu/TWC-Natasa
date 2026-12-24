// "Donate and support the Collective" on /membership (owner's request, 2026-12-21; docs/agents/payments.md): a member picks
// $25, $50, $100 or her own whole-dollar amount and pays on Stripe's page. A visitor, or someone not yet approved, is told
// who may give and sees no form. The server decides whether it is open (`donationStateQuery`), never the page: before the
// first charge's day it says when donations open and offers nothing to press. The server's HTML is the visitor's for
// everyone (the page's rule), so a member's form appears only once the browser knows who is looking.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useShownAgain } from "@/app/shown-again";
import { errorMessage } from "@/features/account/helpers";
import { DONATION } from "@/features/billing/plans";
import type { Viewer } from "@/features/members/queries";
import { Button, Choices, Field, FormAlert, Icon, Input, Notice, QueryGate, TextLink } from "@/ui";
import { AMOUNT_RULE, DONATIONS_OPEN_ON, dollars, parseDollars, type DonationState } from "./donate";
import { useDonationCheckout } from "./mutations";
import { donationStateQuery } from "./queries";

const OTHER = "other";
const AMOUNT_ID = "donate-amount";

export function Donate({ who, userId }: {
  /** Who is looking, once the browser knows (never from the server's HTML). */
  who?: Viewer;
  /** Her account, for a member or an admin. */
  userId?: string;
}) {
  const member = who?.member === true || who?.admin === true;
  return (
    <section id="donate" aria-labelledby="donate-title" className="twc-sec twc-sec--tight twc-donate">
      <h2 id="donate-title" className="twc-h3">Donate and support <i>the Collective</i></h2>
      <p className="twc-lede">
        Members can give to support The Women’s Collective, from {dollars(DONATION.minDollars)} to {dollars(DONATION.maxDollars)}.
        Donations are not tax-deductible.
      </p>
      {member ? userId && <Give userId={userId} /> : <WhoMayGive signedIn={who?.signedIn === true} />}
    </section>
  );
}

/** What a visitor, or someone signed in but not yet approved, is told in place of the form. */
function WhoMayGive({ signedIn }: { signedIn: boolean }) {
  return signedIn
    ? <p className="twc-lede">Donations are for members. Once your application is approved, you can give here.</p>
    : <p className="twc-lede"><TextLink to="/join">Join</TextLink> or <TextLink to="/auth" search={{ next: "/membership" }}>log in</TextLink> to donate.</p>;
}

/** When the address last said she was back from paying, and how long the page may take to change its frame after it. */
let thankedAt = 0;
const SWAP_MS = 10_000;

function Give({ userId }: { userId: string }) {
  const read = useQuery(donationStateQuery(userId));
  // Back from Stripe's page (`#donate-thanks`): said once, and the address becomes the section's own.
  // The page changes to the member frame as it learns who is looking, which draws this section a second time: the thanks go with it.
  const [returned] = React.useState(() => typeof window !== "undefined" && (window.location.hash === "#donate-thanks" || Date.now() - thankedAt < SWAP_MS));
  React.useEffect(() => {
    if (!returned) return;
    if (window.location.hash === "#donate-thanks") thankedAt = Date.now();
    window.history.replaceState(window.history.state, "", "#donate");
    document.getElementById("donate")?.scrollIntoView?.({ block: "start" });
  }, [returned]);
  return (
    <>
      {returned && (
        <Notice tone="ok" icon="heart" role="status" className="twc-donate__thanks">
          Thank you for supporting The Women’s Collective. If your payment went through, a thank-you email is on its way, and Stripe sends your receipt.
        </Notice>
      )}
      <QueryGate query={read} what="donations">
        {({ state }) => (state === "open" ? <Amounts /> : <NotOpen state={state} />)}
      </QueryGate>
    </>
  );
}

/** Before the first charge's day, or when payments are off after it: nothing to press, and nothing misleading. */
function NotOpen({ state }: { state: Exclude<DonationState, "open"> }) {
  return (
    <Notice icon="clock">
      {state === "soon" ? `Donations open on ${DONATIONS_OPEN_ON}.` : "Donations aren’t open just now. Please check back soon."}
    </Notice>
  );
}

function Amounts() {
  const [choice, setChoice] = React.useState(String(DONATION.suggested[1]));
  const [typed, setTyped] = React.useState("");
  const [invalid, setInvalid] = React.useState(false);
  const checkout = useDonationCheckout();
  useShownAgain(() => checkout.reset());
  const amount = choice === OTHER ? parseDollars(typed) : Number(choice);
  const sending = checkout.isPending || checkout.isSuccess;
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (amount === null) {
      setInvalid(true);
      return document.getElementById(AMOUNT_ID)?.focus();
    }
    checkout.mutate(amount, { onSuccess: ({ url }) => window.location.assign(url) });
  }
  return (
    <form method="post" onSubmit={submit} noValidate className="twc-donate__form">
      <Choices
        type="radio" name="donation-amount" legend="Choose an amount" fills
        options={[...DONATION.suggested.map((n) => ({ value: String(n), label: dollars(n) })), { value: OTHER, label: "Other" }]}
        value={[choice]}
        onValueChange={([next]) => { if (next) { setChoice(next); setInvalid(false); checkout.reset(); } }}
      />
      {choice === OTHER && (
        <Field id={AMOUNT_ID} label="Amount in dollars" hint="A whole number, no cents." error={invalid ? AMOUNT_RULE : undefined}>
          <Input compact type="text" inputMode="numeric" autoComplete="off" placeholder="40" value={typed} onChange={(e) => { setTyped(e.currentTarget.value); setInvalid(false); }} />
        </Field>
      )}
      {checkout.isError && <FormAlert>{errorMessage(checkout.error)}</FormAlert>}
      <div>
        <Button type="submit" busy={sending} busyLabel="Opening Stripe…">
          {amount === null ? "Donate" : `Donate ${dollars(amount)}`} <Icon name="arrow-right" />
        </Button>
      </div>
      <p className="twc-hint">You pay by card on Stripe’s page, which sends your receipt.</p>
    </form>
  );
}
