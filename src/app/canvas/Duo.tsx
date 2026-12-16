// The pair of panels that closes the home page and /partnerships (the prototype's duo()): lead a constellation, or partner
// with us. Both pages say the same words; a price here is one of /partnerships' packages. Styles: .twc-duo in twc-sections.css.
import { Icon } from "@/app/layout/twc";
import { PanelFacts } from "@/app/canvas/PanelFacts";
import { ButtonAnchor, ButtonLink } from "@/ui";

const PARTNER = <>Ways to partner <Icon name="arrow" className="twc-arrow" /></>;

/** `packagesHere`: on /partnerships itself, where "Ways to partner" goes to the packages on the page. */
export function Duo({ packagesHere = false }: { packagesHere?: boolean }) {
  return (
    <section aria-label="Lead or partner" className="twc-duo">
      <div className="twc-panel twc-c-sky">
        <span className="twc-eyebrow text-sb-ink!">Ambassadors</span>
        <h2>Lead a <i>constellation</i></h2>
        <p className="copy">Every neighborhood is led by two or three women who live there. Uptown and Downtown Manhattan have their ambassadors and are each looking for a programs lead.</p>
        {/* /contact opens on the leadership topic with this seat in her message. */}
        <ButtonLink to="/contact" search={{ seat: "Ambassador" }}>Apply to be an ambassador <Icon name="arrow" className="twc-arrow" /></ButtonLink>
        <PanelFacts facts={[["Uptown", "One seat open"], ["Downtown", "One seat open"], ["Term", "One year"]]} />
      </div>
      <div className="twc-panel twc-c-blush">
        <span className="twc-eyebrow text-sb-ink!">Partners</span>
        <h2>Partner <i>with</i> us</h2>
        <p className="copy">Bring a space, a product or a budget, and meet the women who run businesses and households in our neighborhoods.</p>
        {packagesHere ? <ButtonAnchor href="#packages" variant="outline">{PARTNER}</ButtonAnchor> : <ButtonLink to="/partnerships" variant="outline">{PARTNER}</ButtonLink>}
        <PanelFacts facts={[["Event", "$500–1,500"], ["Letter", "From $150 an issue"], ["Founding", "From $7,500 a year"]]} />
      </div>
    </section>
  );
}
