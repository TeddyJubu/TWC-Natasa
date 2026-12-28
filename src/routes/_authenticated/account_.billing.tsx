// /account/billing (membership payments slice B5, SYE-57): her standing, her next charge and its price as her
// subscription was made, ending her membership at the end of what she has paid for (never inside the Member monthly
// minimum) and taking that back, Stripe's portal for her card and invoices, and Member → Business. Signed-in only;
// the server decides every amount, date and plan.
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppPage } from "@/app/layout/AppLayout";
import { askConfirm } from "@/app/layout/confirm";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { AirShell } from "@/features/account/AirShell";
import { errorMessage } from "@/features/account/helpers";
import { profileQuery, viewerQuery } from "@/features/members/queries";
import { billingQuery } from "@/features/billing/queries";
import { useBillingAction } from "@/features/billing/mutations";
import { LegalNote } from "@/features/legal/LegalNote";
import type { BillingView } from "@/features/billing/billing-view";
import { BackLink, Button, ButtonAnchor, FormAlert, QueryGate } from "@/ui";

export const Route = createFileRoute("/_authenticated/account_/billing")({
  head: () => ({ meta: [{ title: "Billing — The Women’s Collective" }, { name: "robots", content: "noindex" }] }),
  component: BillingPage,
});

const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });
const TIER: Record<BillingView["tier"], string> = { guest: "Guest", member: "Member", business: "Business", nonprofit: "Nonprofit" };

/** One plain sentence for where she stands. */
function standing(b: BillingView): string {
  switch (b.status) {
    case "trialing": return b.endsAt ? `Your membership ends on ${day(b.endsAt)}.` : `Your membership is active. Your first payment is on ${day(b.nextChargeAt!)}.`;
    case "active": return b.endsAt ? `Your membership ends on ${day(b.endsAt)}.` : "Your membership is active.";
    case "past_due": return b.endsAt ? `Your membership ends on ${day(b.endsAt)}. Your last payment didn’t go through and is still due; Stripe will try it again. If it never goes through, your membership ends sooner.`
      : "Your last payment didn’t go through. Stripe will try again; update your card to keep your membership.";
    case "incomplete": return "Your first payment isn’t finished. Use the link we emailed you, or update your card below.";
    case "starting": return "Your membership payment is being set up.";
    case "paused": return "Your membership payments are paused.";
    case "none":
      if (b.why === "terms") return "Your price has changed since you saved your card. Nothing is charged until you confirm it.";
      if (b.why === "setup") return "Your membership payment is being set up.";
      if (b.why === "failed") return "We couldn’t start your membership payment. Save your card again, or write to us at info@thewomenscollective.club.";
      if (b.why === "ended") return "Your membership payments have ended.";
      return b.cardSaved && b.freeUntil ? `Your card is saved. Your membership starts when you’re approved, and your first payment is on ${day(b.freeUntil)}.` : b.cardSaved ? "Your card is saved. Your first payment is taken when you’re approved."
      : b.payLink ? "Your plan is waiting on your payment details." : b.choices.length ? "Choose a plan to start your membership." : "You have no membership payment.";
  }
}

function BillingPage() {
  const { user } = Route.useRouteContext();
  const own = useQuery(profileQuery(user.id)).data;
  const viewer = useQuery(viewerQuery);
  const billing = useQuery(billingQuery(user.id));
  const act = useBillingAction();
  const name = own?.profile.full_name || user.name || user.email;
  const b = billing.data;
  const busy = act.cancel.isPending || act.keep.isPending || act.upgrade.isPending || act.portal.isPending || act.choose.isPending;
  const failed = [act.cancel, act.keep, act.upgrade, act.portal, act.choose].find((m) => m.isError)?.error;

  /** The payment that failed stays owed when she ends her membership: Stripe goes on trying it. */
  const overdue = b?.status === "past_due";

  // The button she used goes with the change: focus goes to the line that says where she stands now.
  const land = useFocusLanding();
  const landing = () => land(() => document.getElementById("billing-standing"));

  const cancel = async () => {
    if (!b?.cancelFrom) return;
    const charges = b.chargesUntilEnd ? "Your plan has a minimum term, so your monthly payments continue until then; nothing is charged after."
      : overdue ? "Your last payment is still due, and Stripe will try it again: if it never goes through, your membership ends sooner. Nothing else is charged." : "Nothing more is charged.";
    if (!(await askConfirm(`End your membership on ${day(b.cancelFrom)}? ${overdue ? "" : "You keep everything until then. "}${charges}`, "End membership", true, "Keep it"))) return;
    landing();
    act.cancel.mutate();
  };
  const upgrade = async () => {
    if (!b?.upgrade) return;
    // In her trial there is no period to share out: nothing is charged until it ends, then Business's own price.
    const charges = b.status !== "trialing" ? "The difference for the rest of this period is charged now, and isn’t refunded."
      : `Nothing is charged now.${b.nextChargeAt ? ` Your first payment, at the Business price, is on ${day(b.nextChargeAt)}.` : ""}`;
    if (!(await askConfirm(`Move to Business at ${b.upgrade.price}? ${charges}${b.trialUntil ? ` Your free month of Business runs until ${day(b.trialUntil)}, so you can also wait until then.` : ""}`, "Move to Business"))) return;
    landing();
    act.upgrade.mutate();
  };

  return (
    <AppPage trail={false}>
      <AirShell
        page="/account/billing" waiting={billing.isPending} admin={viewer.data?.admin === true} declined={own?.profile.status === "declined"} name={name} avatar={own?.avatarUrl}
        catalogueNumber={own?.profile.status === "approved" ? own.profile.catalogue_number : null}
      >
        <main id="main" tabIndex={-1} className="outline-none">
          <section className="twc-phd">
            <div>
              <span className="twc-eyebrow">Account · Billing</span>
              <h1>Your <i>membership</i> payments</h1>
            </div>
          </section>
          {/* The rule runs the page's width; the rows keep Account settings' (as /account/notifications does). */}
          <section className="air-sec" aria-live="polite">
            <div className="flex max-w-3xl flex-col gap-6">
              <QueryGate query={billing} what="your billing" problem={billing.isError ? errorMessage(billing.error) : undefined}>
                {(b) => !b.enabled ? <p>Membership payments aren’t open yet. Nothing is charged.</p> : (
                  <>
                    <dl className="air-rule">
                      <div className="air-mrow"><dt className="air-lbl">Standing</dt><dd id="billing-standing" tabIndex={-1} className="outline-none">{standing(b)}</dd></div>
                      <div className="air-mrow"><dt className="air-lbl">Tier</dt><dd>{TIER[b.tier]}{b.trialUntil ? `, free until ${day(b.trialUntil)}` : ""}</dd></div>
                      {b.price && <div className="air-mrow"><dt className="air-lbl">Price</dt><dd>{b.price}</dd></div>}
                      {b.nextChargeAt && <div className="air-mrow"><dt className="air-lbl">Next charge</dt><dd>{day(b.nextChargeAt)}</dd></div>}
                    </dl>
                    {failed && <FormAlert>{errorMessage(failed)}</FormAlert>}
                    {/* The one pressed turns until its answer is in; the others wait. */}
                    <div className="flex flex-wrap gap-3">
                      {b.payLink && <ButtonAnchor href={b.payLink}>{b.why === "terms" ? "Confirm your new price" : b.why === "ended" ? "Start again" : b.why === "failed" ? "Save your card again" : "Finish your payment details"}</ButtonAnchor>}
                      {b.choices.map(({ plan, price }) => (
                        <Button key={plan} variant={b.payLink ? "outline" : undefined} disabled={busy && !(act.choose.isPending && act.choose.variables === plan)}
                          busy={act.choose.isPending && act.choose.variables === plan} onClick={() => act.choose.mutate(plan)}>Choose {TIER[plan]}, {price}</Button>
                      ))}
                      {b.upgrade && <Button disabled={busy && !act.upgrade.isPending} busy={act.upgrade.isPending} onClick={() => void upgrade()}>Move to Business, {b.upgrade.price}</Button>}
                      {b.portal && <Button variant="outline" disabled={busy && !act.portal.isPending} busy={act.portal.isPending} busyLabel="Opening Stripe…" onClick={() => act.portal.mutate()}>Card and invoices</Button>}
                      {b.endsAt && <Button variant="outline" disabled={busy && !act.keep.isPending} busy={act.keep.isPending} onClick={() => { landing(); act.keep.mutate(); }}>Keep my membership</Button>}
                      {b.cancelFrom && <Button variant="outline" disabled={busy && !act.cancel.isPending} busy={act.cancel.isPending} onClick={() => void cancel()}>Cancel membership</Button>}
                    </div>
                    <p className="text-[15px]"><LegalNote pages={["/terms", "/privacy"]} /></p>
                    {b.cancelFrom && <p className="twc-fmono">If you cancel, your membership ends on {day(b.cancelFrom)}{b.chargesUntilEnd ? ", the end of your minimum term; your monthly payments continue until then" : overdue ? ", the end of this billing period; your last payment is still due, and if it never goes through your membership ends sooner" : ", the end of what you’ve paid for"}.</p>}
                  </>
                )}
              </QueryGate>
              <BackLink to="/account">Back to your account</BackLink>
            </div>
          </section>
        </main>
      </AirShell>
    </AppPage>
  );
}
