// The membership tiers (the client's Tiers spec's tiers, prices and words, 2026-12-07), drawn as the owner's Claude export of
// 2026-12-18 draws its arches(): an ink section, then three cards side by side (stacked below 1100px), each a colour field with
// the tier's name, its engraving and its kicker over a lighter field with the price, the benefits and the button. Priced
// yearly only (owner's decision, 2026-12-15). Prices come only from
// `src/features/membership/plans.ts`. Buttons as the spec's sign-up table (§6) words them: Guest's "Start free" is the
// weekly letter's email-only signup on the same page (`Letter`, #letter; every page that draws the arches draws the letter),
// "Become a Member" and "Go Business" open the join flow with that plan chosen. The
// directory is members-only (owner decision 2026-11-24). Each benefit is a native <details>: its line opens onto one
// sentence in the owner's prototype's words (2026-12-16), whose key words link to the page where she does that thing. A
// sentence says only what the site does today, and a benefit with nowhere to go has no link. Styles: .twc-arches in twc-sections.css.
// Shared by /membership and the home page. On /membership a signed-in member's cards speak to her (`mine`, owner's request
// 2026-12-18): her own plan is marked as hers, and a bigger one leads to where she can really get it today.
import type * as React from "react";
import { Link } from "@tanstack/react-router";
import { cn } from "@/index";
import { JoinButton } from "@/app/layout/twc";
import { freeUntilLine } from "@/features/membership/free-until";
import { PRICE, usd, type Benefits } from "@/features/membership/plans";
import { ButtonAnchor, ButtonLink, Disclosure } from "@/ui";

/** A benefit's line, and the sentence it opens onto. */
type Benefit = [line: string, sentence: React.ReactNode];
type Tier = { id: Benefits; n: string; tone: string; k: string; p: string; s: string; f: Benefit[]; cta: string; plan?: "member" | "business"; feat?: boolean };

const TIERS: Tier[] = [
  { id: "guest", n: "Guest", tone: "twc-arch--guest", k: "Curious? Start here", p: "Free", s: "always free", cta: "Start free",
    f: [
      ["Newsletter and public calendar", <>Every Thursday, <a href="#letter">the letter</a> brings member stories, local finds and opportunities to your inbox, and <Link to="/events">the calendar</Link> has every public event.</>],
      ["Basic profile: name, photo, business", <>Your name, photo and business are on a card members can find; <Link to="/account">your account</Link> is where you set them.</>],
      ["One free Coffee Connection or happy hour, by member invite", <>A member can invite you to your first social, on the house, with drinks paid separately; see <Link to="/events">what’s coming up</Link>.</>],
      ["Workshops and panels at guest price", <>Buy a ticket at the guest price to <Link to="/events">any panel or workshop</Link> that is open to guests.</>],
      [`Headshot at 67 West, ${usd(PRICE.headshot)}`, <>Book a professional headshot at 67 West St, Greenpoint, or on a constellation photo day: <Link to="/contact">ask us</Link> for a session.</>],
    ] },
  { id: "member", n: "Member", tone: "twc-arch--member", k: "Your constellation", p: usd(PRICE.member.year),
    s: "per year", cta: "Become a Member", plan: "member",
    f: [
      ["Full profile and card in the directory", <>Your work, links and specialty on a full profile, with a card other members can find: <Link to="/account">fill in your profile</Link> and choose what they see.</>],
      ["Professional headshot included", <>One professional headshot a year for your profile, taken at 67 West St or on a constellation photo day: <Link to="/account" hash="headshot">ask for it</Link> in your account.</>],
      ["Your constellation’s directory, chat rooms and feed", <>You belong to one chapter, your own constellation: find members who live and work in the same neighborhoods in the members-only <Link to="/directory">directory</Link>, talk with them in <Link to="/rooms">the chat rooms</Link>, and post and be seen in <Link to="/feed">the news feed</Link>.</>],
      ["Monthly Constellation Zoom, complimentary", <>Free for members, once a month with your chapter, and if you want to lead one, pick a month on the Zoom calendar and <Link to="/zoom">ask to host</Link>.</>],
      ["Coffee Connections, happy hours and meetups included", <><Link to="/events">Every social</Link> in your constellation is included and you only pay for your drinks; if you have a space, <Link to="/events/host">ask to host one</Link>.</>],
      ["One shareable article a month", <>Once a month, publish <Link to="/my-articles" search={{ edit: "new" }}>an article</Link> on the site with a link you can share anywhere.</>],
      ["Member spotlight on rotation", <>Every member with a full <Link to="/account" hash="lexicon">profile</Link> is on the spotlight roster, and when your turn comes, you are featured in the letter.</>],
      ["Member price on workshops and panels", <>Lower ticket prices on expert <Link to="/events">panels and hands-on workshops</Link>.</>],
      ["Apply to speak, host or pitch an idea", <>Pitch a <Link to="/events/propose">panel topic or a workshop</Link> you’d like to lead, or <Link to="/events/host">host an event</Link> for the Collective.</>],
      ["Member perks and selling in the Market", <>A place to sell your work, swap or give things away: <Link to="/account" hash="market">your market</Link>, on your profile for other members to see.</>],
      ["Bring a guest to a Coffee Connection or Happy Hour", <><Link to="/calendar">Invite a friend</Link> to her first Coffee Connection or Happy Hour, free with an RSVP: log in, open the event and send her the invitation from its page.</>],
    ] },
  { id: "business", n: "Business", tone: "twc-arch--business", k: "The whole city", p: usd(PRICE.business.year), s: "per year",
    cta: "Go Business", plan: "business", feat: true,
    f: [
      ["Everything in Member, in every constellation", <>Join the socials and Zooms of all five constellations, not just your own: <Link to="/events">see what’s on</Link>.</>],
      ["Citywide directory search and all chat rooms", <>Search <Link to="/directory">the whole directory</Link> by name, business or neighborhood, and reach members across the whole city in <Link to="/rooms">the chat rooms</Link> of all five constellations.</>],
      ["Gold ribbon, placed first in search, lead form, profile stats", <>Your listing stands out and shows first, with a form for enquiries on your page, and <Link to="/account" hash="leads">your account</Link> keeps the messages and the stats on your weekly views.</>],
      ["Quarterly All-Constellation Zoom", <>A citywide call once a quarter with business members from every constellation; look for its date on <Link to="/calendar">the members’ calendar</Link>.</>],
      ["Two articles a month, plus one newsletter feature each quarter", <>Publish up to <Link to="/my-articles" search={{ edit: "new" }}>two articles</Link> a month, and once a quarter one of them is featured in the letter.</>],
      ["Your yearly spotlight, on the date you choose", <>Book your spotlight whenever it suits you, around a launch or an offer: tell us the date through <Link to="/contact">the contact form</Link>, and fill in <Link to="/account" hash="lexicon">your profile</Link> first, because we write it from that.</>],
      ["Four free workshop tickets a year", <>Four tickets a year on us, then member price: <Link to="/contact">ask us</Link> for yours before you buy, because the online checkout charges the member price.</>],
      ["One headshot refresh a year", <>An updated professional headshot, included every year: <Link to="/account" hash="headshot">ask for a session</Link> in your account.</>],
      ["Post your own offers, plus 15% off Collective Services", <>Promote your offers to members in <Link to="/account" hash="market">your market</Link>, and save 15% on Collective Services.</>],
      ["Priority to speak or host", <>First in line when we choose speakers and hosts, with your <Link to="/events/propose">pitches</Link> and <Link to="/events/host">offers to host</Link> looked at first.</>],
      ["A path to leadership", <>After one year as a Business member, you can apply for a leadership seat (ambassador, programs lead or the Advisory Council) on <Link to="/leadership">the leadership page</Link> or through <Link to="/contact">the contact form</Link>.</>],
    ] },
];

/**
 * The signed-in member's own plan, for her cards (MemberMembership.tsx). `online`: her billing page offers the move to
 * Business now; undefined until that is known. `billing`: membership payments are open, so her plan is on that page.
 * `standing`: her account page has the Membership section, which an admin's has not (AdminAccount.tsx).
 */
export type Mine = { plan: Benefits; online?: boolean; billing: boolean; standing: boolean };

const ORDER: readonly Benefits[] = ["guest", "member", "business"];

/** The foot of a member's card: hers leads to it, a smaller one is hers already, a bigger one to how she gets it today. */
function MineFoot({ tier, mine }: { tier: Tier; mine: Mine }) {
  if (tier.id === mine.plan) {
    if (mine.billing) return <ButtonLink to="/account/billing" variant="outline">See your membership</ButtonLink>;
    return mine.standing
      ? <ButtonLink to="/account" hash="membership" variant="outline">See your membership</ButtonLink>
      : <p className="twc-arch__has">This is your plan</p>;
  }
  if (tier.id === "guest") return <ButtonAnchor href="#letter" variant="outline">Get the letter</ButtonAnchor>;
  if (ORDER.indexOf(tier.id) < ORDER.indexOf(mine.plan)) return <p className="twc-arch__has">Included in your plan</p>;
  const online = tier.id === "business" && mine.online === true;
  const known = tier.id !== "business" || mine.online !== undefined;
  const id = `arch-${tier.id}-how`;
  return (
    <>
      {/* Two lines' room from the start, so the button stays put when the answer comes. */}
      <p id={id} className="twc-arch__how">
        {known && (online ? "You see the price and confirm it on your billing page." : "You can’t switch online yet. Write to us and we’ll help you move.")}
      </p>
      <ButtonLink to={online ? "/account/billing" : "/contact"} variant={tier.feat ? undefined : "outline"} aria-describedby={id}>
        {tier.id === "business" ? "Upgrade to Business" : "Become a Member"}
      </ButtonLink>
    </>
  );
}

/** The arches section. `heading` is "h2" on a page that has its own h1 (home), "h1" where it opens the page (/membership).
 *  `mine` is the signed-in member's own plan, there alone. */
export function Arches({ heading: H = "h2", mine }: { heading?: "h1" | "h2"; mine?: Mine } = {}) {
  const free = freeUntilLine();
  const T = H === "h1" ? "h2" : "h3"; // the tiers sit one level under the headline
  return (
    <section className="twc-arches" aria-labelledby="arches-title">
      <div className="twc-shead twc-arches__head">
        <div>
          <span className="twc-eyebrow">Membership 2027</span>
          <H id="arches-title" className="twc-h2 mt-3">Community is free to try. <i>Belonging</i> is a commitment.</H>
          {free && <p className="twc-lede mt-3">{free}</p>}
        </div>
        <p className="twc-meta twc-arches__bill">Billed yearly</p>
      </div>
      <div className="twc-arch-row">
        {TIERS.map((t) => (
          <div key={t.n} className={cn("twc-arch", t.tone)}>
            <div className="twc-arch__top">
              <T className="twc-arch__title">{t.n}</T>
              <span className="twc-arch__icon" aria-hidden />
              <span className="twc-arch__k">{t.k}</span>
              {t.id === mine?.plan ? <span className="twc-arch__badge">Your plan</span> : t.feat && <span className="twc-arch__badge">Most promotion</span>}
            </div>
            <div className="twc-arch__body">
              <p className="twc-arch__amt">{t.p}</p>
              <p className="twc-arch__per">{t.s}</p>
              <ul>{t.f.map(([line, sentence]) => <li key={line}><Disclosure look="ring" label={line}><p>{sentence}</p></Disclosure></li>)}</ul>
              {mine ? <MineFoot tier={t} mine={mine} /> : t.plan
                ? <JoinButton plan={t.plan} variant={t.feat ? undefined : "outline"} arrow={false}>{t.cta}</JoinButton>
                : <ButtonAnchor href="#letter" variant="outline">{t.cta}</ButtonAnchor>}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
