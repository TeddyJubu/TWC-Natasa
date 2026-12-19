import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { Duo } from "@/app/canvas/Duo";
import { StarDictionary } from "@/app/canvas/StarDictionary";
import { PartnershipForm } from "@/features/contact/PartnershipForm";
import type { Interest } from "@/features/contact/partnership";
import { FormCopyProvider } from "@/features/form-copy/FormCopy";
import { loadFormCopy } from "@/features/form-copy/queries";
import { PRICE, usd } from "@/features/membership/plans";
import { ButtonAnchor } from "@/ui";

const TITLE = "Partnerships — The Women’s Collective";
const DESCRIPTION = "Sponsor, collaborate or support: ways to partner with The Women’s Collective that fit your goals and budget.";

export const Route = createFileRoute("/partnerships")({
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
  loader: () => loadFormCopy("partnership"),
  component: PartnershipsPage,
});

// The Claude export's partner page (partner(); owner, 2026-12-14 and 2026-12-19), with its packages and prices (2026-12-16). Its
// "Partnership in action" stories are flagged there as examples to replace with real ones, so they are left out until real
// ones exist. What a funded membership costs follows the Member price (plans.ts).
// `action` is the card's button: to the packages, or to the form with `interest` already chosen.
const FUND_ONE = usd(PRICE.member.year), FUND_FIVE = usd(PRICE.member.year * 5);
const WAYS: { title: string; field: string; text: string; items: string[]; action: string; interest?: Interest }[] = [
  { title: "Sponsor", field: "twc-c-butter", text: "Put your business in front of our community through The Collective Letter or an in-person event.",
    items: ["Newsletter sponsorship from $150 per issue", "Your logo or image, a short message, and a link", "Event packages can include on-site recognition and reserved seats"], action: "View sponsor packages" },
  { title: "Collaborator", field: "twc-c-lilac", text: "Co-create a coffee, panel, or workshop with The Women’s Collective. Bring a venue, a product, or expertise you’d like to share.",
    items: ["Agree on the event and what each of us will contribute", "Be credited as a co-host on the event listing and promotion", "Meet members and take part in the event"], action: "Pitch a collaboration", interest: "Co-creating an event" },
  { title: "Supporter", field: "twc-c-lime", text: "Help a woman join The Women’s Collective by covering her annual membership.",
    items: [`${FUND_ONE} funds one membership. ${FUND_FIVE} funds five.`, "We match the memberships you fund with applicants", "Choose to be thanked in The Collective Letter or support anonymously"], action: "Fund a membership", interest: "Funding a membership" },
];
const PACKAGES = [
  ["Newsletter sponsor", "$150 per issue or $400 for three", "One labeled placement in The Collective Letter with an image or logo, a short message, and a link."],
  ["Event sponsor", "$500–1,500", "At $500: logo on the event listing, a thank-you at the event, and two reserved seats. At $1,500: add a short welcome, a sponsor table where the venue allows, and a sponsor QR code for guests who choose to hear from you."],
  ["Fund memberships", `${FUND_ONE} for one or ${FUND_FIVE} for five`, "Cover annual memberships for applicants, with an optional thank-you in The Collective Letter."],
  ["Constellation partner", "$3,000 a year", "Recognition on one neighborhood page for 12 months, sponsorship of four scheduled events, and space to offer a perk to members."],
  ["Founding partner", "From $7,500 a year", "A custom proposal with agreed homepage visibility, named events, and a defined number of funded memberships or scholarships."],
];
const QUESTIONS = [
  ["What does partnering mean?", "You support the Collective with money, space or expertise, and reach our members in a way that fits your goals."],
  ["Can I support without sponsoring?", "Yes. Fund a membership or Incubator seat as a Supporter."],
  ["Is my support tax-deductible?", "Not at this time. The Collective is a business, not a registered nonprofit."],
];

function PartnershipsPage() {
  const copy = Route.useLoaderData();
  const t = (text: string) => copy?.[text] ?? text;
  const [interest, setInterest] = useState<Interest | null>(null);
  // The canvas sets one word of each headline in italic; an admin's own wording shows as written.
  const title = t("Ways to partner");
  const talk = t("Talk to us");
  return (
    <FormCopyProvider copy={copy}>
    <AppPage>
      <AppNav bare />
      <main id="main" tabIndex={-1} className="outline-none">
        <section className="twc-phd">
          <div className="min-w-0">
            <span className="twc-eyebrow">{t("Work with us")}</span>
            <h1 className="twc-display">{title === "Ways to partner" ? <>Ways to <i>partner</i></> : title}</h1>
            <p className="twc-lede">{t("Whether you’re a neighborhood business, a global brand or someone who wants to give back, there is a way to partner that fits your goals and budget.")}</p>
          </div>
        </section>

        <section aria-label="Ways to partner" className="twc-fieldcs">
          {WAYS.map((w) => (
            <div key={w.title} className={`twc-field-c ${w.field}`}>
              <h2>{w.title}</h2>
              <p>{w.text}</p>
              <ul>{w.items.map((x) => <li key={x}>{x}</li>)}</ul>
              <div className="twc-field-c__act">
                <ButtonAnchor href={w.interest ? "#talk" : "#packages"} size="caps" onClick={() => w.interest && setInterest(w.interest)}>{w.action}</ButtonAnchor>
              </div>
            </div>
          ))}
        </section>

        <section id="packages" aria-labelledby="packages-title" className="twc-sec">
          <div className="twc-shead"><h2 id="packages-title" className="twc-h2">Sponsor <i>packages</i></h2></div>
          {PACKAGES.map(([name, amount, text]) => (
            <div key={name} className="twc-pkg"><h3>{name}</h3><span className="twc-pkg__amt">{amount}</span><p>{text}</p></div>
          ))}
        </section>

        <section aria-labelledby="questions-title" className="twc-sec">
          <div className="twc-twocol">
            <div>
              <h2 id="questions-title" className="twc-h3">Common <i>questions</i></h2>
              <ul className="twc-qlist">
                {QUESTIONS.map(([q, a]) => <li key={q}><span>Q</span><div><em>{q}</em>{a}</div></li>)}
              </ul>
            </div>
            <div id="talk" tabIndex={-1} className="twc-partnerform bg-sb-cream outline-none">
              <h2 className="twc-h3">{talk === "Talk to us" ? <>Talk to <i>us</i></> : talk}</h2>
              <PartnershipForm interest={interest} onInterest={setInterest} />
            </div>
          </div>
        </section>

        <Duo packagesHere />
        <StarDictionary />
      </main>
      <AppFooter bare />
    </AppPage>
    </FormCopyProvider>
  );
}
