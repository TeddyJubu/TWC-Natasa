// /directory for someone signed out (DESIGN.md "Member directory"): the Claude export's page head and invite (owner's
// request, 2026-12-19) around one answer, that the full directory and its map are for members. Since 2026-12-21 (owner's
// ask: "add only 6, then say log in to see the full list and the map") the answer follows up to six members, names and
// portraits only, drawn at random on every visit from those who said yes to it (`directoryPreviewQuery`, preview.server.ts);
// none yet, and the page is the head, the way in and the invite alone. No search, grid of the club, count, map, profile
// link or neighborhood, ever. The members are read in the browser, so none is in the page's HTML.
import { useQuery } from "@tanstack/react-query";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { JoinButton } from "@/app/layout/twc";
import { StarDictionary } from "@/app/canvas/StarDictionary";
import { initials } from "@/index";
import { ButtonLink, Img } from "@/ui";
import { directoryPreviewQuery } from "./queries";

/**
 * The few members, each a name and a portrait (her initials when she has none or it won't load). A read that is on its
 * way, has failed or came back empty draws nothing at all: the way in below stands on its own, so there is never an empty
 * grid, an error or a gap to fill.
 */
function MemberPreview() {
  const members = useQuery(directoryPreviewQuery).data?.members;
  if (!members?.length) return null;
  return (
    <div className="dir-preview">
      <h2 className="twc-h3">A few of <i>our members</i></h2>
      <ul className="dir-people dir-preview__list">
        {members.map((m) => (
          <li key={`${m.name}|${m.photo ?? ""}`} className="dcard">
            <div className="dcard-ph"><Img src={m.photo} alt="" decoding="async" fallback={<span className="dcard-mono" aria-hidden>{initials(m.name)}</span>} /></div>
            <p className="dprev-name">{m.name}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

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
            <MemberPreview />
            <h2 className="twc-h3">The directory is for <i>members</i></h2>
            <p className="twc-lede">Members find each other here, by name, business or neighborhood, beside a map of the five constellations.</p>
            <ButtonLink to="/auth" search={{ next: "/directory" }}>Log in to see the full list and the map</ButtonLink>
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
