import { createFileRoute } from "@tanstack/react-router";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { Arches } from "@/app/canvas/Arches";
import { Letter } from "@/app/canvas/Letter";
import { PAID_FROM, PRICE, usd } from "@/features/membership/plans";

const TITLE = "Membership — The Women’s Collective";
const DESCRIPTION = `Guest is free. Member is ${usd(PRICE.member.month)} a month for your own constellation, Business ${usd(PRICE.business.month)} a month for every constellation, plus a Nonprofit rate. Paid membership starts ${PAID_FROM}.`;

export const Route = createFileRoute("/membership")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: MembershipPage,
});

// The client's Tiers spec (2026-12-07), §2 to §5, as written. Prices come from plans.ts; the rest is the spec's own words.

/** §2: what each tier includes. Columns: Guest, Member, Business. */
const INCLUDES: [string, string, string, string][] = [
  ["Newsletter and public calendar", "Yes", "Yes", "Yes"],
  ["Coffee Connections, happy hours, meetups", "One free visit by member invite", "Included in her constellation", "Included in every constellation"],
  ["Constellation Zoom", "No", "Monthly, her constellation", "Any constellation, plus the quarterly All-Constellation Zoom"],
  ["Directory and chat rooms", "No", "Her constellation", "All constellations, citywide search"],
  ["Profile (the Lexicon)", "Basic: name, photo, business", "Full profile and card", "Full profile, gold ribbon, placed first in search, lead form, profile stats"],
  ["News feed posts", "No", "Unlimited", "Unlimited"],
  ["Articles with a shareable link", "No", "1 a month", "3 a month, plus one featured in the newsletter each quarter"],
  ["Monday Highlights", "No", "Can be picked", "A guaranteed spotlight once a year: newsletter, Instagram and a short reel"],
  ["Workshops and panels", `Guest price (e.g. ${usd(PRICE.workshopGuestExample)})`, `Member price (e.g. ${usd(PRICE.workshopMemberExample)})`, "4 free tickets a year, then member price"],
  ["Speak, host or pitch an idea", "No", "Can apply", "Gets priority"],
  ["Headshot", usd(PRICE.headshot), usd(PRICE.headshot), "One refresh a year included"],
  ["Perks and Market", "No", "Member perks, can sell in the Market", "Can post her own offers, plus 15% off Collective Services"],
  ["Bring a guest", "No", "Yes, to a Coffee Connection or Happy Hour", "Yes"],
];

/** §3: events, included or ticketed. Columns: Members, Guests. */
const EVENTS: [string, string, string][] = [
  ["Constellation Zoom (monthly)", "Included, her constellation", "No"],
  ["All-Constellation Zoom (quarterly)", "Business only", "No"],
  ["Coffee Connections, happy hours, meetups", "Included (drinks paid separately)", "First visit free by member invitation"],
  ["Expert panels", "Member price", "Guest price"],
  ["Hands-on workshops", "Member price", "Guest price, when open to guests"],
  ["Incubator Growth Sessions", "Separate paid program, members only", "No"],
  ["Yearly flagship event and Awards night", "Ticketed for everyone; members get early access", "Ticketed"],
];

/** §4: founding members and upgrades. */
const FOUNDING = [
  `North Brooklyn Founding 50: Member access free in 2027, a Founding badge, and Business locked at ${usd(PRICE.founderBusiness.year)}/year or ${usd(PRICE.founderBusiness.month)}/month while she stays a member.`,
  "First 12 Western Queens members: the same founding terms.",
  `Registered by 31 Dec 2026 (any constellation): keeps her free profile and map pin. Member costs ${usd(PRICE.firstYearMember2027)} for her first year (2027).`,
  "How founders upgrade: her account is tagged “Founder”, so the founder price appears automatically on “Upgrade to Business”. If she upgrades in 2027, her free year simply becomes Business.",
  `From 2028: she chooses Member at ${usd(PRICE.member.year)}/year or founder Business at ${usd(PRICE.founderBusiness.year)}/year.`,
  "Trial: one free month of Business in spring 2027, timed with the first All-Constellation Zoom.",
  "Rule: if she cancels and comes back, she pays the standard price.",
];

/** The club's contact address, as the footer gives it. */
const CONTACT_EMAIL = "info@thewomenscollective.club";

/** §5: payment rules, as plain facts. The cancel address is the club's own contact address. */
const PAYMENT = [
  `Monthly plans: ${PRICE.member.minimumMonths}-month minimum for Member. After that she can cancel any time, effective at the end of the paid month, with no partial refunds.`,
  "Yearly plans: about two months free. Full refund within 14 days if she hasn’t attended an included event.",
  "Auto-renewal: every plan renews automatically, with a reminder email 14 days before each yearly renewal.",
  `Cancelling: in her account settings, or by email to ${CONTACT_EMAIL}.`,
  "When she leaves: her profile, posts and photos are removed within 30 days.",
  "Removal for breaking the Code of Conduct: no refund.",
  "Shown before checkout: price, minimum term, renewal, refund rule and how to cancel.",
];

/** How joining works (§7, the steps that exist today: no payment step before 2027). */
const JOIN_STEPS = [
  { field: "twc-c-lime", title: "Choose", text: "Your constellation, then your plan: Guest, Member or Business." },
  { field: "twc-c-butter", title: "Apply", text: "One form, about you and your work. An application is a request, not a confirmed place." },
  { field: "twc-c-sky", title: "Welcome", text: "Every application is read by a person. We reply by email; once you’re approved, your member card, events and the members’ directory open to you." },
];

function Table({ caption, head, rows }: { caption: string; head: string[]; rows: string[][] }) {
  return (
    <div className="twc-ptable-wrap" tabIndex={0} role="region" aria-label={caption}>
      <table className="twc-ptable">
        <caption className="sr-only">{caption}</caption>
        <thead><tr>{head.map((h, i) => <th key={h || i} scope="col">{h}</th>)}</tr></thead>
        <tbody>{rows.map(([first, ...rest]) => (
          <tr key={first}><th scope="row">{first}</th>{rest.map((c, i) => <td key={i}>{c}</td>)}</tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function Facts({ id, title, items }: { id: string; title: string; items: string[] }) {
  return (
    <section aria-labelledby={id} className="twc-sec twc-sec--tight">
      <h2 id={id} className="twc-h3 mb-5">{title}</h2>
      <ul className="twc-pfacts">{items.map((x) => <li key={x}>{x}</li>)}</ul>
    </section>
  );
}

/** The membership page: the arches, the start date and founding terms, what each tier includes, events, founding
 *  terms, payment rules, how joining works, then the letter (#letter, where Guest's "Start free" leads). */
function MembershipPage() {
  return (
    <AppPage>
      <AppNav />
      <main id="main" tabIndex={-1} className="outline-none">
        <Arches heading="h1" />
        <section className="twc-sec twc-sec--tight">
          <p className="twc-lede max-w-[70ch]">Paid membership starts {PAID_FROM}; nothing is charged before then. Women who join in 2026 get founding terms.</p>
        </section>
        <section aria-labelledby="includes-title" className="twc-sec twc-sec--tight">
          <h2 id="includes-title" className="twc-h3 mb-5">What each tier includes</h2>
          <Table caption="What each tier includes" head={["What she gets", "Guest", "Member", "Business"]} rows={INCLUDES} />
          <p className="mt-4 text-[15px] text-sb-muted">Nonprofit: {usd(PRICE.nonprofit.year)} a year, with proof of status; gets Business benefits.</p>
        </section>
        <section aria-labelledby="events-title" className="twc-sec twc-sec--tight">
          <h2 id="events-title" className="twc-h3 mb-5">Events: included or ticketed</h2>
          <Table caption="Events: included or ticketed" head={["Event", "Members", "Guests"]} rows={EVENTS} />
        </section>
        <Facts id="founding-title" title="Founding members and upgrades" items={FOUNDING} />
        <Facts id="payment-title" title="Payment rules" items={PAYMENT} />
        <section aria-labelledby="joining-title">
          <div className="twc-sec twc-sec--tight">
            <div className="twc-shead mb-0">
              <h2 id="joining-title" className="twc-h2">How joining works</h2>
              <p className="twc-meta">Three steps</p>
            </div>
          </div>
          <ol className="twc-steps twc-steps--3">
            {JOIN_STEPS.map((s, i) => (
              <li key={s.title} className={`twc-tile ${s.field}`}>
                <div>
                  <span className="no">{String(i + 1).padStart(2, "0")}</span>
                  <h3>{s.title}</h3>
                </div>
                <p>{s.text}</p>
              </li>
            ))}
          </ol>
        </section>
        <Letter />
      </main>
      <AppFooter />
    </AppPage>
  );
}
