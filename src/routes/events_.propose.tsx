import { createFileRoute } from "@tanstack/react-router";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { Icon } from "@/app/layout/twc";
import { ButtonLink } from "@/ui";
import { EventRequestForm } from "@/features/contact/EventRequestForm";

const TITLE = "Propose an event — The Women’s Collective";
const DESCRIPTION = "A panel topic, a workshop, a walk or a supper club: tell The Women’s Collective what you’d like to see, or what you’d like to lead.";

export const Route = createFileRoute("/events_/propose")({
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
  component: ProposeEventPage,
});

// The approved prototype's form as a page of its own, so an email, a benefit or a member can link straight to it.
function ProposeEventPage() {
  return (
    <AppPage>
      <AppNav bare />
      <main id="main" tabIndex={-1} className="outline-none">
        <div className="twc-phd">
          <div className="twc-fhead">
            <span className="twc-eyebrow">Have an idea?</span>
            <h1 className="twc-display">Propose an <i>event</i></h1>
            <p className="twc-lede">A panel topic, a workshop you’d love to attend, a walk or a supper club. Tell us what you’d like to see, or what you’d like to lead, and we’ll help make it happen.</p>
          </div>
        </div>
        <div className="twc-fbody">
          <div className="twc-ftwo">
            <EventRequestForm kind="event_proposal" />
            <aside aria-labelledby="other-title" className="twc-fieldc twc-c-blush">
              <h2 id="other-title">Have a space?</h2>
              <p>Own a café, studio, shop or bar? Host a coffee, happy hour or workshop and meet the women who live and work in your neighborhood.</p>
              <ButtonLink to="/events/host" className="mt-2 self-start">Host an event <Icon name="arrow" className="twc-arrow" /></ButtonLink>
            </aside>
          </div>
        </div>
      </main>
      <AppFooter bare />
    </AppPage>
  );
}
