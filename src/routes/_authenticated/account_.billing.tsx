// /account/billing (membership payments slice B5, SYE-57): her standing, her next charge and its price as her
// subscription was made, ending her membership at the end of what she has paid for (never inside the Member monthly
// minimum) and taking that back, Stripe's portal for her card and invoices, and Member → Business. Signed-in only;
// the server decides every amount, date and plan.
import { Link, createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppPage } from "@/app/layout/AppLayout";
import { InlineError } from "@/app/layout/app-ui";
import { askConfirm } from "@/app/layout/confirm";
import { AirShell } from "@/features/account/AirShell";
import { errorMessage } from "@/features/account/helpers";
import { profileQuery, viewerQuery } from "@/features/members/queries";
import { billingQuery } from "@/features/billing/queries";
import { useBillingAction } from "@/features/billing/mutations";
import type { BillingView } from "@/features/billing/billing-view";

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
    case "past_due": return "Your last payment didn’t go through. Stripe will try again; update your card to keep your membership.";
    case "incomplete": return "Your first payment isn’t finished. Use the link we emailed you, or update your card below.";
    case "starting": return "Your membership payment is being set up.";
    case "paused": return "Your membership payments are paused.";
    case "none": return b.cardSaved ? "Your card is saved. Nothing is charged until you’re approved, and never before 1 January 2027."
      : b.payLink ? "Your plan is waiting on your payment details." : "You have no membership payment.";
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
  const busy = act.cancel.isPending || act.keep.isPending || act.upgrade.isPending || act.portal.isPending;
  const failed = [act.cancel, act.keep, act.upgrade, act.portal].find((m) => m.isError)?.error;

  const cancel = async () => {
    if (!b?.cancelFrom) return;
    const charges = b.chargesUntilEnd ? "Your plan has a minimum term, so your monthly payments continue until then; nothing is charged after." : "Nothing more is charged.";
    if (!(await askConfirm(`End your membership on ${day(b.cancelFrom)}? You keep everything until then. ${charges}`, "End membership", true, "Keep it"))) return;
    act.cancel.mutate();
  };
  const upgrade = async () => {
    if (!b?.upgrade) return;
    if (!(await askConfirm(`Move to Business at ${b.upgrade.price}? The difference for the rest of this period is charged now.`, "Move to Business"))) return;
    act.upgrade.mutate();
  };

  return (
    <AppPage trail={false}>
      <AirShell
        page="/account" admin={viewer.data?.admin === true} declined={own?.profile.status === "declined"} name={name} avatar={own?.avatarUrl}
        catalogueNumber={own?.profile.status === "approved" ? own.profile.catalogue_number : null}
      >
        <main id="main" tabIndex={-1} className="outline-none">
          <section className="twc-phd">
            <div>
              <span className="twc-eyebrow">Account · Billing</span>
              <h1>Your <i>membership</i> payments</h1>
            </div>
          </section>
          <section className="air-sec flex max-w-[62ch] flex-col gap-6" aria-live="polite">
            {billing.isPending && <p role="status">Loading your billing…</p>}
            {billing.isError && <InlineError message={errorMessage(billing.error)} onRetry={() => void billing.refetch()} />}
            {b && !b.enabled && <p>Membership payments aren’t open yet. Nothing is charged.</p>}
            {b?.enabled && (
              <>
                <dl className="air-rule">
                  <div className="air-mrow"><dt className="air-lbl">Standing</dt><dd>{standing(b)}</dd></div>
                  <div className="air-mrow"><dt className="air-lbl">Tier</dt><dd>{TIER[b.tier]}</dd></div>
                  {b.price && <div className="air-mrow"><dt className="air-lbl">Price</dt><dd>{b.price}</dd></div>}
                  {b.nextChargeAt && <div className="air-mrow"><dt className="air-lbl">Next charge</dt><dd>{day(b.nextChargeAt)}</dd></div>}
                </dl>
                {failed && <p role="alert" className="text-sm text-danger">{errorMessage(failed)}</p>}
                <div className="flex flex-wrap gap-3">
                  {b.payLink && <a className="twc-btn" href={b.payLink}>Finish your payment details</a>}
                  {b.upgrade && <button type="button" className="twc-btn" disabled={busy} onClick={() => void upgrade()}>Move to Business, {b.upgrade.price}</button>}
                  {b.portal && <button type="button" className="twc-btn twc-btn--outline" disabled={busy} onClick={() => act.portal.mutate()}>{act.portal.isPending ? "Opening Stripe…" : "Card and invoices"}</button>}
                  {b.endsAt && <button type="button" className="twc-btn twc-btn--outline" disabled={busy} onClick={() => act.keep.mutate()}>Keep my membership</button>}
                  {b.cancelFrom && <button type="button" className="twc-btn twc-btn--outline" disabled={busy} onClick={() => void cancel()}>Cancel membership</button>}
                </div>
                {b.cancelFrom && <p className="twc-fmono">If you cancel, your membership ends on {day(b.cancelFrom)}{b.chargesUntilEnd ? ", the end of your minimum term; your monthly payments continue until then" : ", the end of what you’ve paid for"}.</p>}
              </>
            )}
            <Link to="/account" className="twc-link twc-hit self-start">Back to your account</Link>
          </section>
        </main>
      </AirShell>
    </AppPage>
  );
}
