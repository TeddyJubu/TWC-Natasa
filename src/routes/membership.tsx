import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useLocation } from "@tanstack/react-router";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { Arches, type Mine } from "@/app/canvas/Arches";
import { Letter } from "@/app/canvas/Letter";
import { StarDictionary } from "@/app/canvas/StarDictionary";
import { Donate } from "@/features/donate/Donate";
import { profileQuery, viewerQuery, type Viewer } from "@/features/members/queries";
import { inMemberFrame, loadMemberFrame, memberFrame, readyMemberFrame, sessionQuery } from "@/features/membership/member-page";
import { REFUND_DAYS } from "@/features/billing/plans";
import { PAID_FROM, PRICE, usd } from "@/features/membership/plans";
import { EVENTS, INCLUDES, PAYMENT } from "@/features/membership/tiers-spec";
import { Disclosure, FactsTable } from "@/ui";

const TITLE = "Membership — The Women’s Collective";
const DESCRIPTION = `Guest is free. Member is ${usd(PRICE.member.year)} a year for your own constellation, Business ${usd(PRICE.business.year)} a year for every constellation. Paid membership starts ${PAID_FROM}.`;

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
  // In the browser only: the server's page says nothing about who is looking.
  loader: ({ context }) => (import.meta.env.SSR ? undefined : readyMemberFrame(context.queryClient)),
  component: MembershipPage,
});

/** How joining works (§7, the steps that exist today: no payment step before 2027). */
const JOIN_STEPS = [
  { field: "twc-c-lime", title: "Choose", text: "Your constellation, then your plan: Guest, Member or Business." },
  { field: "twc-c-butter", title: "Apply", text: "One form, about you and your work. An application is a request, not a confirmed place." },
  { field: "twc-c-sky", title: "Welcome", text: "Every application is read by a person. We reply by email; once you’re approved, your member card, events and the members’ directory open to you." },
];

/** One of the page's fuller facts, folded under the founding members: `id` is its heading's, an address of its own. */
function Fold({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <Disclosure look="fold" level={2} headingId={id} label={title} headingClassName="twc-folds__title" summaryClassName="twc-folds__row">
        <div className="twc-folds__body">{children}</div>
      </Disclosure>
    </section>
  );
}

/** An address that names a fold (#payment-title) opens it; its heading is where the browser lands either way. */
function useFoldInAddress() {
  const hash = useLocation().hash;
  React.useEffect(() => {
    const fold = hash ? document.getElementById(hash.replace(/^#/, ""))?.closest(".ui-details--fold")?.querySelector("details") : null;
    if (fold) fold.open = true; // its own toggle event tells the button
  }, [hash]);
}

/** The export's "Founding members", in its layout; every claim is the Tiers spec's §4 (`FOUNDING`, which canvas-pages.test.tsx holds it to). */
function FoundingMembers() {
  return (
    <section className="twc-sec twc-sec--tight twc-founding">
      <p className="twc-lede">One price in every constellation, billed yearly. Paid membership starts {PAID_FROM}; nothing is charged before then. Full refund within {REFUND_DAYS} days if you haven’t attended an included event.</p>
      <h2 id="founding-title" className="twc-h3">Founding <i>members</i></h2>
      <p className="twc-lede">The North Brooklyn Founding 50 and the first 12 Western Queens members are our Founding Members: a thank-you to the women who helped get the Collective started. They receive:</p>
      <ul>
        <li><b>A complimentary first year of Member.</b> Member access is free in 2027.</li>
        <li><b>A Founding badge.</b></li>
        <li><b>Business, if she wants it.</b> If she upgrades in 2027, her free year simply becomes Business.</li>
        <li><b>From 2028,</b> she chooses Member at {usd(PRICE.member.year)} a year or Business at {usd(PRICE.business.year)} a year.</li>
      </ul>
      <p className="twc-lede"><b>Registered by 31 December 2026?</b> In any constellation, you keep your free profile and map pin.</p>
      <p className="twc-lede"><b>Curious about Business?</b> There is one free month of it in spring 2027, timed with the first All-Constellation Zoom. If you cancel and come back, you pay the standard price.</p>
    </section>
  );
}

/** The page itself, the same for everyone but the cards' feet (`mine`) and the donation section's body (`who`, `userId`): the
 *  arches, the founding members, Donate (#donate), the fuller facts folded, then the letter (#letter, where Guest's "Start
 *  free" leads). */
function Plans({ mine, who, userId }: { mine?: Mine; who?: Viewer; userId?: string }) {
  useFoldInAddress();
  return (
    <>
      <Arches heading="h1" mine={mine} />
      <FoundingMembers />
      <Donate who={who} userId={userId} />
      <div className="twc-folds">
        <Fold id="includes-title" title="What each tier includes">
          <FactsTable labelledBy="includes-title" head={["What she gets", "Guest", "Member", "Business"]} rows={INCLUDES} />
        </Fold>
        <Fold id="events-title" title="Events: included or ticketed">
          <FactsTable labelledBy="events-title" head={["Event", "Members", "Guests"]} rows={EVENTS} />
        </Fold>
        <Fold id="payment-title" title="Payment rules">
          <ul className="twc-pfacts">{PAYMENT.map((x) => <li key={x}>{x}</li>)}</ul>
        </Fold>
        <Fold id="joining-title" title="How joining works">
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
        </Fold>
      </div>
      <Letter />
    </>
  );
}

const noSubscribe = () => () => {};

/**
 * The membership page (the Claude export's `membership()`, owner's request 2026-12-18). A member or an admin sees it in the
 * member frame, its nav's "Upgrade" (or "Membership") marked; a visitor, or someone not yet approved, under the site header.
 * The server's HTML is the visitor's for everyone, so nothing in it says who is looking, and hydration matches; the
 * browser then changes to the frame once, when all its header says is known. From another member page it is known
 * already (the loader), so the frame is the first thing drawn.
 */
function MembershipPage() {
  const hydrated = React.useSyncExternalStore(noSubscribe, () => true, () => false);
  const seen = useQuery({ ...viewerQuery, staleTime: 60_000 }).data;
  const viewer = hydrated && inMemberFrame(seen) ? seen : undefined;
  const me = useQuery({ ...sessionQuery, enabled: !!viewer }).data;
  const own = useQuery({ ...profileQuery(me?.id ?? ""), enabled: !!me });
  const [, loaded] = React.useState<unknown>(memberFrame);
  React.useEffect(() => {
    if (viewer && !memberFrame()) loadMemberFrame().then((f) => loaded(() => f), () => undefined); // its code didn't come: the page stays as it is
  }, [viewer]);
  const Frame = memberFrame();
  // A profile that couldn't be read is undefined, never "no profile" (null): her header and cards would say she has no plan.
  // The server's HTML says nothing about who is looking, so `who` is known only once the browser has hydrated.
  const who = hydrated ? seen : undefined;
  if (viewer && Frame && me && own.data !== undefined) return <Frame me={me} viewer={viewer} own={own.data}>{(mine) => <Plans mine={mine} who={who} userId={me.id} />}</Frame>;
  return (
    <AppPage>
      <AppNav />
      <main id="main" tabIndex={-1} className="outline-none">
        <Plans who={who} userId={me?.id} />
        <StarDictionary />
      </main>
      <AppFooter />
    </AppPage>
  );
}
