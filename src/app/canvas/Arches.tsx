// The membership arches (the canvas's arches() drawing, with the client's Tiers spec's tiers, prices and words, 2026-12-07): three
// tiers as arched colour fields on the stone shelf, priced yearly only (owner's decision, 2026-12-15). Prices come only from
// `src/features/membership/plans.ts`. Buttons as the spec's sign-up table (§6) words them: Guest's "Start free" is the
// weekly letter's email-only signup on the same page (`Letter`, #letter; every page that draws the arches draws the letter),
// "Become a Member" and "Go Business" open the join flow with that plan chosen. The
// directory is members-only (owner decision 2026-11-24). Each benefit is a native <details>: its line opens onto one
// sentence, whose key words link to the page where she does that thing (owner's request, 2026-12-14). A sentence says
// only what the site does today, and a benefit with nowhere to go has no link. Styles: .twc-arches in twc-sections.css.
// Shared by /membership and the home page.
import type * as React from "react";
import { Link } from "@tanstack/react-router";
import { cn } from "@/index";
import { JoinButton } from "@/app/layout/twc";
import { freeUntilLine } from "@/features/membership/free-until";
import { PAID_FROM, PRICE, usd } from "@/features/membership/plans";
import { ButtonAnchor, Disclosure } from "@/ui";

/** A benefit's line, and the sentence it opens onto. */
type Benefit = [line: string, sentence: React.ReactNode];
type Tier = { n: string; field: string; k: string; p: string; s: string; f: Benefit[]; cta: string; plan?: "member" | "business"; feat?: boolean };

const TIERS: Tier[] = [
  { n: "Guest", field: "twc-arch--white", k: "Try it", p: "Free", s: "always free", cta: "Start free",
    f: [
      ["Newsletter and public calendar", <><a href="#letter">The letter</a> comes every Thursday, and <Link to="/events">the calendar</Link> has every public event.</>],
      ["Basic profile: name, photo, business", <>Your card shows your name, your photo and your business; <Link to="/account">your account</Link> is where you set them.</>],
      ["One free Coffee Connection or happy hour, by member invite", <>A member invites you to your first one, free with an RSVP, and you pay only for your drinks; see <Link to="/events">what’s coming up</Link>.</>],
      ["Workshops and panels at guest price", <>Pay the guest price for <Link to="/events">any panel or workshop</Link> that’s open to guests.</>],
      [`Headshot at 67 West, ${usd(PRICE.headshot)}`, <>Your portrait, professionally done at 67 West St, Greenpoint: <Link to="/contact">ask us</Link> for a session.</>],
    ] },
  { n: "Member", field: "twc-arch--blush", k: "Belong", p: usd(PRICE.member.year),
    s: "per year", cta: "Become a Member", plan: "member",
    f: [
      ["Full profile and card in the directory", <><Link to="/account">Fill in your profile</Link> with your work, your links and your answers, and choose what other members see.</>],
      ["Professional headshot included", <>One session a year is on us: <Link to="/account" hash="headshot">ask for it</Link> in your account.</>],
      ["Your constellation’s directory, chat rooms and feed", <>Find the women near you in the members-only <Link to="/directory">directory</Link>, and talk with them in <Link to="/rooms">the chat rooms</Link> and <Link to="/feed">the news feed</Link>.</>],
      ["Monthly Constellation Zoom, complimentary", <>Meet your constellation on Zoom each month, free, and if you’d like to lead one, pick a month and <Link to="/zoom">ask to host</Link>.</>],
      ["Coffee Connections, happy hours and meetups included", <><Link to="/events">Every social</Link> in your constellation is included, you pay only for your drinks, and if you have a space you can <Link to="/events/host">ask to host one</Link>.</>],
      ["One shareable article a month", <>Once a month, publish <Link to="/my-articles" search={{ edit: "new" }}>an article</Link> with its own link to share.</>],
      ["Member spotlight on rotation", <>We feature members in turn in the letter; a full <Link to="/account" hash="lexicon">profile</Link> makes you eligible.</>],
      ["Member price on workshops and panels", <>Pay the member price at <Link to="/events">panels and workshops</Link>.</>],
      ["Apply to speak, host or pitch an idea", <>Pitch us a <Link to="/events/propose">panel topic or a workshop</Link>, or <Link to="/events/host">offer your space</Link> for an event.</>],
      ["Member perks and selling in the Market", <>Sell, swap or give things away from <Link to="/account" hash="market">your market</Link>, on your profile for other members to see.</>],
      ["Bring a guest to a Coffee Connection or Happy Hour", <><Link to="/calendar">Invite</Link> a friend to her first one, free: log in, open the event and send her the invitation from its page.</>],
    ] },
  { n: "Business", field: "twc-arch--cobalt", k: "Be seen", p: usd(PRICE.business.year), s: "per year",
    cta: "Go Business", plan: "business", feat: true,
    f: [
      ["Everything in Member, in every constellation", <>Coffees, happy hours, meetups and Zooms in every constellation, not only your own: <Link to="/events">see what’s on</Link>.</>],
      ["Citywide directory search and all chat rooms", <>Search <Link to="/directory">the whole directory</Link> by name, business or neighborhood, across all five constellations, and join <Link to="/rooms">the chat rooms</Link> of every one.</>],
      ["Gold ribbon, placed first in search, lead form, profile stats", <>Your card stands out and comes first, members can write to you from your page, and <Link to="/account" hash="leads">your account</Link> keeps their messages and your weekly views.</>],
      ["Quarterly All-Constellation Zoom", <>One Zoom a quarter brings every constellation together; look for its date on <Link to="/calendar">the members’ calendar</Link>.</>],
      ["Two articles a month, plus one newsletter feature each quarter", <>Publish <Link to="/my-articles" search={{ edit: "new" }}>two articles</Link> a month, and once a quarter we feature one in the letter.</>],
      ["Your yearly spotlight, on the date you choose", <>Tell us the date you’d like through <Link to="/contact">the contact form</Link>; we write it from <Link to="/account" hash="lexicon">your profile</Link>, so fill that in first.</>],
      ["Four free workshop tickets a year", <>Four a year are on us: <Link to="/contact">ask us</Link> for yours before you buy, because the online checkout charges the member price.</>],
      ["One headshot refresh a year", <><Link to="/account" hash="headshot">Ask for a session</Link> in your account once a year, and we’ll update your portrait.</>],
      ["Post your own offers, plus 15% off Collective Services", <>Post offers in <Link to="/account" hash="market">your market</Link>, and pay 15% less for the Collective’s own paid services.</>],
      ["Priority to speak or host", <>Your <Link to="/events/propose">pitches</Link> and <Link to="/events/host">offers to host</Link> are looked at first.</>],
      ["A path to leadership", <>See who leads each constellation on <Link to="/leadership">the leadership page</Link>, and tell us through <Link to="/contact">the contact form</Link> if you’d like to be next.</>],
    ] },
];

/** The arches section. `heading` is "h2" on a page that has its own h1 (home), "h1" where it opens the page (/membership). */
export function Arches({ heading: H = "h2" }: { heading?: "h1" | "h2" } = {}) {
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
      </div>
      <div className="twc-arch-row">
        {TIERS.map((t) => (
          <div key={t.n} className={cn("twc-arch", t.field)}>
            {t.feat && <span className="twc-arch__badge">Most visibility</span>}
            <T className="twc-arch__title">{t.n}</T>
            <span className="twc-arch__k">{t.k}</span>
            <p className="twc-arch__amt">{t.p}</p>
            <p className="twc-arch__per">{t.s}</p>
            <ul>{t.f.map(([line, sentence]) => <li key={line}><Disclosure look="line" label={line}><p>{sentence}</p></Disclosure></li>)}</ul>
            {t.plan
              ? <JoinButton plan={t.plan} variant={t.feat ? "on-cobalt" : "outline"} arrow={false}>{t.cta}</JoinButton>
              : <ButtonAnchor href="#letter" variant="outline">{t.cta}</ButtonAnchor>}
          </div>
        ))}
      </div>
    </section>
  );
}
