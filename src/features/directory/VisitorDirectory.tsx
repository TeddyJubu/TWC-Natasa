// /directory for someone signed out (DESIGN.md "Member directory"): the Claude export's page head and invite (owner's
// request, 2026-12-19) around one answer, that the directory is for members (owner's answer the same day: visitors see
// no member here, the preview's PIN on or off). It reads nothing, so no member can be in it.
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { JoinButton } from "@/app/layout/twc";
import { StarDictionary } from "@/app/canvas/StarDictionary";
import { ButtonLink } from "@/ui";

export function VisitorDirectory() {
  return (
    <AppPage>
      <AppNav />
      <main id="main" tabIndex={-1} className="outline-none">
        <section className="twc-phd">
          <div className="min-w-0">
            <span className="twc-eyebrow">Directory &amp; map</span>
            <h1 className="twc-display"><span className="whitespace-nowrap">Women-owned,</span> <i>nearby</i></h1>
            <p className="twc-lede">The women of the Collective, across Brooklyn, Queens and Manhattan.</p>
          </div>
        </section>
        <section className="twc-sec twc-sec--tight">
          <div className="dir-shut">
            <h2 className="twc-h3">The directory is for <i>members</i></h2>
            <p className="twc-lede">Members find each other here, by name, business or neighborhood, beside a map of the five constellations.</p>
            <ButtonLink to="/auth" search={{ next: "/directory" }}>Log in to access the directory</ButtonLink>
          </div>
        </section>
        <section className="twc-invite" aria-labelledby="invite-title">
          <h2 id="invite-title" className="twc-h2">Want to be listed in the <i>Collective Directory?</i></h2>
          <p>Apply to join the Collective and introduce your work to women across our neighborhoods.</p>
          <JoinButton arrow={false}>Apply for membership</JoinButton>
        </section>
        <StarDictionary />
      </main>
      <AppFooter />
    </AppPage>
  );
}
