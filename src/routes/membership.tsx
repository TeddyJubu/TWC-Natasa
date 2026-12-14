import { createFileRoute } from "@tanstack/react-router";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { Arches } from "@/app/canvas/Arches";
import { Letter } from "@/app/canvas/Letter";
import { PAID_FROM, PRICE, usd } from "@/features/membership/plans";
import { EVENTS, FOUNDING, INCLUDES, PAYMENT } from "@/features/membership/tiers-spec";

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

/** How joining works (§7, the steps that exist today: no payment step before 2027). */
const JOIN_STEPS = [
  { field: "twc-c-lime", title: "Choose", text: "Your constellation, then your plan: Guest, Member or Business." },
  { field: "twc-c-butter", title: "Apply", text: "One form, about you and your work. An application is a request, not a confirmed place." },
  { field: "twc-c-sky", title: "Welcome", text: "Every application is read by a person. We reply by email; once you’re approved, your member card, events and the members’ directory open to you." },
];

/** On a phone each row stacks: its name, then one line per tier, labelled by `data-col` (.twc-ptable). The explicit roles
 *  keep it a table for screen readers there, since `display` other than a table's drops them in some browsers. */
function Table({ labelledBy, head, rows }: { labelledBy: string; head: string[]; rows: string[][] }) {
  return (
    <table role="table" aria-labelledby={labelledBy} className="twc-ptable">
      <thead role="rowgroup"><tr role="row">{head.map((h) => <th key={h} role="columnheader" scope="col">{h}</th>)}</tr></thead>
      <tbody role="rowgroup">{rows.map(([first, ...rest]) => (
        <tr key={first} role="row"><th role="rowheader" scope="row">{first}</th>{rest.map((c, i) => <td key={head[i + 1]} role="cell" data-col={head[i + 1]}>{c}</td>)}</tr>
      ))}</tbody>
    </table>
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
        <section className="twc-sec twc-sec--tight">
          <h2 id="includes-title" className="twc-h3 mb-5">What each tier includes</h2>
          <Table labelledBy="includes-title" head={["What she gets", "Guest", "Member", "Business"]} rows={INCLUDES} />
          <p className="mt-4 text-[15px] text-sb-muted">Nonprofit: {usd(PRICE.nonprofit.year)} a year, with proof of status; gets Business benefits.</p>
        </section>
        <section className="twc-sec twc-sec--tight">
          <h2 id="events-title" className="twc-h3 mb-5">Events: included or ticketed</h2>
          <Table labelledBy="events-title" head={["Event", "Members", "Guests"]} rows={EVENTS} />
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
