import { createFileRoute } from "@tanstack/react-router";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { Icon } from "@/app/layout/twc";
import { ButtonLink } from "@/ui";
import { EventRequestForm } from "@/features/contact/EventRequestForm";

const TITLE = "Host an event — The Women’s Collective";
const DESCRIPTION = "Own a café, studio, shop or bar? Host a coffee, happy hour or workshop with The Women’s Collective and meet the women who live and work in your neighborhood.";

export const Route = createFileRoute("/events_/host")({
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
  component: HostEventPage,
});

// The approved prototype's form as a page of its own, so an email, a benefit or a member can link straight to it.
function HostEventPage() {
  return (
    <AppPage>
      <AppNav bare />
      <main id="main" tabIndex={-1} className="outline-none">
        <div className="twc-phd">
          <div className="twc-fhead">
            <span className="twc-eyebrow">Have a space?</span>
            <h1 className="twc-display">Host an <i>event</i></h1>
            <p className="twc-lede">Own a café, studio, shop or bar? Host a coffee, happy hour or workshop and meet the women who live and work in your neighborhood.</p>
          </div>
        </div>
        <div className="twc-fbody">
          <div className="twc-ftwo">
            <EventRequestForm kind="event_host" />
            <aside aria-labelledby="other-title" className="twc-fieldc twc-c-band-butter">
              <h2 id="other-title">Have an idea?</h2>
              <p>A panel topic, a workshop you’d love to attend, a walk or a supper club. Tell us what you’d like to see, or what you’d like to lead.</p>
              <ButtonLink to="/events/propose" className="mt-2 self-start">Propose an event <Icon name="arrow" className="twc-arrow" /></ButtonLink>
            </aside>
          </div>
        </div>
      </main>
      <AppFooter bare />
    </AppPage>
  );
}
