// The membership arches (the canvas's arches() drawing, with the client's Tiers spec's tiers, prices and words, 2026-12-07): four
// tiers as arched colour fields on the stone shelf, with the Monthly / Yearly switch. Prices come only from
// `src/features/membership/plans.ts`. Buttons as the spec's sign-up table (§6) words them: Guest's "Start free" is the
// weekly letter's email-only signup on the same page (`Letter`, #letter; every page that draws the arches draws the letter),
// "Become a Member" and "Go Business" open the join flow with that plan chosen, and Nonprofit applies as Business. The
// directory is members-only (owner decision 2026-11-24). Styles: .twc-arches in twc-sections.css. Shared by /membership
// and the home page.
import * as React from "react";
import { cn } from "@/index";
import { JoinButton } from "@/app/layout/twc";
import { freeUntilLine } from "@/features/membership/free-until";
import { PAID_FROM, PRICE, usd } from "@/features/membership/plans";

type Tier = { n: string; field: string; k: string; p: [string, string]; s: [string, string]; f: string[]; cta: string; plan?: "member" | "business"; feat?: boolean };

const TIERS: Tier[] = [
  { n: "Guest", field: "twc-arch--white", k: "Try it", p: ["Free", "Free"], s: ["always free", "always free"], cta: "Start free",
    f: ["The newsletter and the public calendar", "One free Coffee Connection or happy hour, by member invite", "Workshops and panels at the guest price"] },
  { n: "Member", field: "twc-arch--blush", k: "Belong", p: [usd(PRICE.member.month), usd(PRICE.member.year)],
    s: [`per month, ${PRICE.member.minimumMonths}-month minimum`, "per year"], cta: "Become a Member", plan: "member",
    f: ["Coffee Connections, happy hours and meetups in your constellation", "Monthly Constellation Zoom", "Your constellation’s members-only directory and chat rooms", "Your full profile and card", "Unlimited news feed posts, one article a month", "Member price on workshops and panels", "Bring a guest to a Coffee Connection or happy hour"] },
  { n: "Business", field: "twc-arch--cobalt", k: "Be seen", p: [usd(PRICE.business.month), usd(PRICE.business.year)], s: ["per month", "per year"],
    cta: "Go Business", plan: "business", feat: true,
    f: ["Everything in Member, in every constellation", "Quarterly All-Constellation Zoom", "Citywide directory search", "Gold ribbon, placed first in search, lead form and profile stats", "A guaranteed yearly spotlight: newsletter, Instagram and a short reel", "4 free workshop tickets a year", "One headshot refresh a year", "15% off Collective Services"] },
  { n: "Nonprofit", field: "twc-arch--butter", k: "Give back", p: [usd(PRICE.nonprofit.year), usd(PRICE.nonprofit.year)], s: ["per year, yearly only", "per year"],
    cta: "Apply", plan: "business",
    f: ["Business benefits", "Proof of nonprofit status required", "Apply as Business and tell us about your organization"] },
];

/** The arches section. `heading` is "h2" on a page that has its own h1 (home), "h1" where it opens the page (/membership). */
export function Arches({ heading: H = "h2" }: { heading?: "h1" | "h2" } = {}) {
  const [yearly, setYearly] = React.useState(true); // the canvas opens on Yearly
  const i = yearly ? 1 : 0;
  const free = freeUntilLine();
  const T = H === "h1" ? "h2" : "h3"; // the tiers sit one level under the headline
  return (
    <section className="twc-arches" aria-labelledby="arches-title">
      <div className="twc-shead twc-arches__head">
        <div>
          <span className="twc-eyebrow">Membership from {PAID_FROM}</span>
          <H id="arches-title" className="twc-h2 mt-3">Community is free to try. <i>Belonging</i> is a commitment.</H>
          {free && <p className="twc-lede mt-3">{free}</p>}
        </div>
        <div className="twc-bill" role="group" aria-label="Billing">
          <button type="button" aria-pressed={!yearly} onClick={() => setYearly(false)}>Monthly</button>
          <span aria-hidden>·</span>
          <button type="button" aria-pressed={yearly} onClick={() => setYearly(true)}>Yearly, about two months free</button>
        </div>
      </div>
      <div className="twc-arch-row">
        {TIERS.map((t) => (
          <div key={t.n} className={cn("twc-arch", t.field)}>
            {t.feat && <span className="twc-arch__badge">Most visibility</span>}
            <T className="twc-arch__title">{t.n}</T>
            <span className="twc-arch__k">{t.k}</span>
            <p className="twc-arch__amt">{t.p[i]}</p>
            <p className="twc-arch__per">{t.s[i]}</p>
            <ul>{t.f.map((x) => <li key={x}>{x}</li>)}</ul>
            {t.plan
              ? <JoinButton plan={t.plan} className={t.feat ? "twc-btn--on-cobalt" : "twc-btn--outline"}>{t.cta}</JoinButton>
              : <a href="#letter" className="twc-btn twc-btn--outline">{t.cta}</a>}
          </div>
        ))}
      </div>
    </section>
  );
}
