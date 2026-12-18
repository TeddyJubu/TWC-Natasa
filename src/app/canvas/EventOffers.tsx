// The prototype's event panels (evOffer()): propose an event and host one, on the home page after the program and on
// /events, where a third asks members to bring a guest. Styles: .twc-duo and .twc-panel in twc-sections.css.
import { cn } from "@/index";
import { Icon } from "@/app/layout/twc";
import { ButtonLink } from "@/ui";

const Go = () => <Icon name="arrow" className="twc-arrow" />;

export function EventOffers({ guest = false }: { /** /events: the third panel, Bring a guest, and the #propose and #host addresses. */ guest?: boolean }) {
  return (
    <section className={cn("twc-duo twc-duo--offers", guest && "twc-duo--three")} aria-label={guest ? "Ideas, hosts and guests" : "Ideas and hosts"}>
      <div className="twc-panel twc-panel--short twc-c-ev-marigold">
        <span className="twc-eyebrow text-sb-ink!">Have an idea?</span>
        <h2 id={guest ? "propose" : undefined}>Propose an <i>event</i></h2>
        <p className="copy">A panel topic, a workshop you’d love to attend, a walk or a supper club. Tell us what you’d like to see, or what you’d like to lead, and we’ll help make it happen.</p>
        <ButtonLink to="/events/propose">Propose an event <Go /></ButtonLink>
      </div>
      <div className="twc-panel twc-panel--short twc-c-ev-pink">
        <span className="twc-eyebrow text-sb-ink!">Have a space?</span>
        <h2 id={guest ? "host" : undefined}>Host an <i>event</i></h2>
        <p className="copy">Own a café, studio, shop or bar? Host a coffee, happy hour or workshop and meet the women who live and work in your neighborhood.</p>
        <ButtonLink to="/events/host">I’m interested in hosting <Go /></ButtonLink>
      </div>
      {guest && (
        <div className="twc-panel twc-panel--short twc-c-ev-mint">
          <span className="twc-eyebrow text-sb-ink!">Know someone?</span>
          <h2>Bring a <i>guest</i></h2>
          <p className="copy">Members can invite a friend to her first Coffee Connection or Happy Hour, free with an RSVP. After that she can join, or buy a ticket to an event that’s open to guests.</p>
          <ButtonLink to="/membership" className="self-start">See membership <Go /></ButtonLink>
        </div>
      )}
    </section>
  );
}
