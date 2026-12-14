// The membership arches (the canvas's arches() drawing, with the client's Tiers spec's tiers, prices and words, 2026-12-07): four
// tiers as arched colour fields on the stone shelf, with the Monthly / Yearly switch. Prices come only from
// `src/features/membership/plans.ts`. Buttons as the spec's sign-up table (§6) words them: Guest's "Start free" is the
// weekly letter's email-only signup on the same page (`Letter`, #letter; every page that draws the arches draws the letter),
// "Become a Member" and "Go Business" open the join flow with that plan chosen, and Nonprofit applies as Business. The
// directory is members-only (owner decision 2026-11-24). Each benefit is a native <details>: its line opens onto one
// sentence, whose key words link to the page where she does that thing (owner's request, 2026-12-14). A sentence says
// only what the site does today, and a benefit with nowhere to go has no link. Styles: .twc-arches in twc-sections.css.
// Shared by /membership and the home page.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { cn } from "@/index";
import { JoinButton } from "@/app/layout/twc";
import { freeUntilLine } from "@/features/membership/free-until";
import { PAID_FROM, PRICE, usd } from "@/features/membership/plans";

/** A benefit's line, and the sentence it opens onto. */
type Benefit = [line: string, sentence: React.ReactNode];
type Tier = { n: string; field: string; k: string; p: [string, string]; s: [string, string]; f: Benefit[]; cta: string; plan?: "member" | "business"; feat?: boolean };

const TIERS: Tier[] = [
  { n: "Guest", field: "twc-arch--white", k: "Try it", p: ["Free", "Free"], s: ["always free", "always free"], cta: "Start free",
    f: [
      ["The newsletter and the public calendar", <><a href="#letter">The letter</a> comes every Thursday, and <Link to="/events">the calendar</Link> has every public event.</>],
      ["One free Coffee Connection or happy hour, by member invite", <>A member invites you to your first one, free with an RSVP, and you pay only for your drinks; see <Link to="/events">what’s coming up</Link>.</>],
      ["Workshops and panels at the guest price", <>Pay the guest price for <Link to="/events">any panel or workshop</Link> that’s open to guests.</>],
    ] },
  { n: "Member", field: "twc-arch--blush", k: "Belong", p: [usd(PRICE.member.month), usd(PRICE.member.year)],
    s: [`per month, ${PRICE.member.minimumMonths}-month minimum`, "per year"], cta: "Become a Member", plan: "member",
    f: [
      ["Coffee Connections, happy hours and meetups in your constellation", <><Link to="/events">Every social</Link> in your constellation is included, you pay only for your drinks, and if you have a space you can <Link to="/events/host">ask to host one</Link>.</>],
      ["Monthly Constellation Zoom", <>Meet your constellation on Zoom, and if you’d like to lead a Zoom, pick a month and <Link to="/zoom">ask to host</Link>.</>],
      ["Your constellation’s members-only directory and chat rooms", <>Find the women near you in <Link to="/directory">the directory</Link>, which opens to members only.</>],
      ["Your full profile and card", <><Link to="/account">Fill in your profile</Link> with your work, your links and your answers, and choose what other members see.</>],
      ["Unlimited news feed posts, one article a month", <>Post in <Link to="/feed">the news feed</Link> as often as you like, and once a month publish <Link to="/my-articles" search={{ edit: "new" }}>an article</Link> with its own link to share.</>],
      ["Member price on workshops and panels", <>Pay the member price at <Link to="/events">panels and workshops</Link>, and pitch us a <Link to="/events/propose">panel topic</Link> or a workshop of your own.</>],
      ["Bring a guest to a Coffee Connection or happy hour", <><Link to="/calendar">Invite</Link> a friend to her first one, free: log in, open the event and send her the invitation from its page.</>],
    ] },
  { n: "Business", field: "twc-arch--cobalt", k: "Be seen", p: [usd(PRICE.business.month), usd(PRICE.business.year)], s: ["per month", "per year"],
    cta: "Go Business", plan: "business", feat: true,
    f: [
      ["Everything in Member, in every constellation", <>Coffees, happy hours, meetups and Zooms in every constellation, not only your own: <Link to="/events">see what’s on</Link>.</>],
      ["Quarterly All-Constellation Zoom", <>One Zoom a quarter brings every constellation together; look for its date on <Link to="/calendar">the members’ calendar</Link>.</>],
      ["Citywide directory search", <>Search <Link to="/directory">the whole directory</Link> by name, business or neighborhood, across all five constellations.</>],
      ["Gold ribbon, placed first in search, lead form and profile stats", <>Your card stands out and comes first, members can write to you from your page, and <Link to="/account" hash="leads">your account</Link> keeps their messages and your weekly views.</>],
      ["A guaranteed yearly spotlight: newsletter, Instagram and a short reel", <>We write it from <Link to="/account" hash="lexicon">your profile</Link>, so fill that in first.</>],
      ["4 free workshop tickets a year", <>Four a year are on us: <Link to="/contact">ask us</Link> for yours before you buy, because the online checkout charges the member price.</>],
      ["One headshot refresh a year", <><Link to="/account" hash="headshot">Ask for a session</Link> in your account once a year, and we’ll update your portrait.</>],
      ["15% off Collective Services", <>You pay 15% less for the Collective’s own paid services.</>],
    ] },
  { n: "Nonprofit", field: "twc-arch--butter", k: "Give back", p: [usd(PRICE.nonprofit.year), usd(PRICE.nonprofit.year)], s: ["per year, yearly only", "per year"],
    cta: "Apply", plan: "business",
    f: [
      ["Business benefits", <>Everything on the Business list, at the nonprofit rate.</>],
      ["Proof of nonprofit status required", <>We ask for proof of your nonprofit status for this rate; if you’re not sure what counts, <Link to="/contact">ask us</Link>.</>],
      ["Apply as Business and tell us about your organization", <>There’s no separate form: <Link to="/join" search={{ plan: "business" }}>choose Business</Link> and tell us about your organization in your application.</>],
    ] },
];

/** One benefit: its line, with the bands' + that turns to × while open (kept on the last word's line), then its sentence. */
function BenefitLine({ benefit: [line, sentence] }: { benefit: Benefit }) {
  const last = line.lastIndexOf(" ") + 1;
  return (
    <li>
      <details>
        <summary><span>{line.slice(0, last)}<span className="whitespace-nowrap">{line.slice(last)}<span className="twc-arch__cue" aria-hidden /></span></span></summary>
        <p>{sentence}</p>
      </details>
    </li>
  );
}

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
            <ul>{t.f.map((b) => <BenefitLine key={b[0]} benefit={b} />)}</ul>
            {t.plan
              ? <JoinButton plan={t.plan} className={t.feat ? "twc-btn--on-cobalt" : "twc-btn--outline"}>{t.cta}</JoinButton>
              : <a href="#letter" className="twc-btn twc-btn--outline">{t.cta}</a>}
          </div>
        ))}
      </div>
    </section>
  );
}
