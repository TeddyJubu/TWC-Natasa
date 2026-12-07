// The join flow's second step (Tiers spec §7 step 2): after the constellation, the plan, with its price and terms. Guest
// is no application: it leads to the weekly letter's email-only sign-up. Nonprofit is a note under Business. Each choice
// is a link (?plan=), so it works before the page's script has loaded and switching keeps the form's answers.
import { Link } from "@tanstack/react-router";
import { NewsletterSignup } from "@/features/newsletter/NewsletterSignup";
import { NONPROFIT_NOTE, PAID_FROM, PLANS, isAppliedPlan, type AppliedPlan } from "@/features/membership/plans";

const FIELD: Record<string, string> = { guest: "twc-c-stone", member: "twc-c-blush", business: "twc-c-sky" };

export function PlanChoice({ area }: { area: string }) {
  return (
    <section aria-labelledby="plan-title" className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h2 id="plan-title" className="twc-h3">Choose your plan</h2>
        <p className="twc-lede">Paid membership starts {PAID_FROM}; nothing is charged before then. An application is a request, not a confirmed place.</p>
      </div>
      <ul className="grid sm:grid-cols-3">
        {PLANS.map((p, i) => (
          <li key={p.id} className="flex">
            <Link to="/join" search={{ area, plan: p.id }} className={`twc-farea w-full ${FIELD[p.id]}`}>
              <span aria-hidden className="twc-fmono">{String(i + 1).padStart(2, "0")}</span>
              <span className="flex flex-col gap-3">
                <span className="twc-farea__name">{p.name} <span className="twc-arrow" aria-hidden>→</span></span>
                <span className="text-[15px] leading-[1.5]"><b className="font-semibold">{p.price}</b>. {p.terms}</span>
                <span className="text-[15px] leading-[1.5]">{p.who}.</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="text-[15px] text-sb-muted">{NONPROFIT_NOTE}</p>
    </section>
  );
}

/** Above the form: the plan it's for, and the other. The form stays mounted, so her answers stay too. */
export function PlanSwitch({ area, plan }: { area: string; plan: AppliedPlan }) {
  const chosen = PLANS.find((p) => p.id === plan)!;
  return (
    <p className="text-[15px] text-sb-muted">
      Plan: <b className="font-semibold text-sb-ink">{chosen.name}</b>, {chosen.price}.{" "}
      {PLANS.filter((p) => isAppliedPlan(p.id) && p.id !== plan).map((p) => (
        <Link key={p.id} to="/join" search={{ area, plan: p.id }} replace className="twc-inlink">Switch to {p.name}</Link>
      ))}
    </p>
  );
}

/** Guest: no application, the weekly letter and the public calendar. */
export function GuestSignup({ area }: { area: string }) {
  return (
    <section aria-labelledby="guest-title" className="flex max-w-[60ch] flex-col gap-5">
      <h2 id="guest-title" className="twc-h3">Join as a guest</h2>
      <p className="twc-lede">Guests don’t apply. Leave your email for the weekly letter and the public calendar; you can apply for a membership any time.</p>
      <NewsletterSignup />
      <p className="text-[15px] text-sb-muted">
        <Link to="/join" search={{ area }} className="twc-inlink">Choose another plan</Link>
      </p>
    </section>
  );
}
