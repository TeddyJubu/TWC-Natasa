// The weekly letter, with its own email-only signup (no application needed): one card, its words beside the form.
// `#letter` is where the Guest arch's "Get the newsletter" leads on the same page, so it sits on every page that draws
// the arches (the home page and /membership); "Get launch news" on the bands leads to the home page's. On the home page
// the prototype's dark "Your brand here" card stands beside it (`partner`); its third card, "Hear from members", waits
// for real quotes. Styles: .twc-letter in twc-sections.css.
import { cn } from "@/index";
import { NewsletterSignup } from "@/features/newsletter/NewsletterSignup";
import { ButtonLink, Panel } from "@/ui";

export function Letter({ partner = false, send }: {
  /** The spotlight-partner card beside the letter: the home page only. */
  partner?: boolean;
  /** The workbench's own; the pages use the signup's. */
  send?: React.ComponentProps<typeof NewsletterSignup>["send"];
}) {
  return (
    <section id="letter" aria-labelledby="letter-title" className={cn("twc-letter", partner && "twc-letter--pair")}>
      <Panel className="twc-letter__card">
        <div className="twc-letter__words">
          <p className="twc-eyebrow">Every Thursday</p>
          <h2 id="letter-title" className="twc-card__title">The Collective letter</h2>
          <p className="twc-letter__big">Member stories, local finds and opportunities.</p>
          <p>One email a week. Unsubscribe in a click. Guests welcome.</p>
        </div>
        <NewsletterSignup className="twc-letter__form" send={send} />
      </Panel>
      {partner && <SpotlightPartner />}
    </section>
  );
}

function SpotlightPartner() {
  return (
    <Panel as="aside" dark aria-labelledby="spotlight-partner-title" className="twc-spotcard">
      <div className="twc-spotcard__in">
        <p className="twc-eyebrow text-sb-paper!">Spotlight partner</p>
        <h2 id="spotlight-partner-title" className="twc-card__title">Your brand here</h2>
        <p>One partner per season on the homepage, in the letter and at every gathering.</p>
        <ButtonLink to="/partnerships" hash="packages" variant="paper">See packages</ButtonLink>
      </div>
      <div aria-hidden className="twc-spotcard__strip twc-c-tomato">Partner</div>
    </Panel>
  );
}
