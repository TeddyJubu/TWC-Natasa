import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { JoinButton } from "@/app/layout/twc";
import { Bands } from "@/app/canvas/Bands";
import { FindConstellation } from "@/app/canvas/FindConstellation";
import { StarDictionary } from "@/app/canvas/StarDictionary";
import { viewerQuery } from "@/features/members/queries";

const TITLE = "Constellations — The Women’s Collective";
const DESCRIPTION = "One collective, five local worlds: North Brooklyn, Western Queens, Brownstone Brooklyn, Uptown and Downtown Manhattan.";

export const Route = createFileRoute("/constellations")({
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
  component: ConstellationsPage,
});

/** The Claude export's constellations page (owner's request, 2026-12-19): its page head, then the five bands at once;
 *  after them the site's own zip code search (Tiers spec §6) and, for a visitor, the invite to be listed (owner,
 *  2026-12-16); the export's Star dictionary closes it. */
function ConstellationsPage() {
  return (
    <AppPage>
      <AppNav />
      <main id="main" tabIndex={-1} className="outline-none">
        <section className="twc-phd">
          <div className="min-w-0">
            <span className="twc-eyebrow">Neighborhoods</span>
            <h1 className="twc-display">Five <i>Constellations</i></h1>
            <p className="twc-lede">
              One collective, five local worlds.<br />Each constellation has its own neighborhood feed, <br className="max-[700px]:hidden" />member directory, chat rooms and ambassador.
              <span className="mt-2.5 block">Every member belongs to one home constellation.<br />Business members connect across all five.</span>
            </p>
          </div>
        </section>
        <Bands cardHeading="h2" />
        <FindConstellation />
        <Invite />
        <StarDictionary />
      </main>
      <AppFooter />
    </AppPage>
  );
}

/** Shown to a visitor, the server's HTML included; a signed-in woman has applied or can from her account. It shows no
 *  member: the directory itself is members-only (owner's decision, 2026-11-24). */
function Invite() {
  const viewer = useQuery(viewerQuery).data;
  if (viewer?.signedIn) return null;
  return (
    <section className="twc-invite" aria-labelledby="invite-title">
      <h2 id="invite-title" className="twc-h2">Want to be listed in the <i>Collective Directory?</i></h2>
      <p>Apply to join the Collective and introduce your work to women across our neighborhoods.</p>
      <JoinButton arrow={false}>Apply for membership</JoinButton>
    </section>
  );
}
