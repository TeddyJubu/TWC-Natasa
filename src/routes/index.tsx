import { useRef, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { calEventsQuery, calProgramQuery } from "@/features/cal/queries";
import { monthName, upcomingSpan } from "@/features/cal/event-state";
import { pinlessOn } from "@/app/site-preview";
import { PastEvents } from "@/features/events/PastEvents";
import { pastEvents } from "@/features/events/past-events";
import { rosterQuery } from "@/features/roster/queries";
import { viewerQuery } from "@/features/members/queries";
import { currentDraw, stripMembers } from "@/app/canvas/strip";
import { ProfileCard, ProfileSlider } from "@/app/canvas/ProfileCards";
import { Duo } from "@/app/canvas/Duo";
import { EventOffers } from "@/app/canvas/EventOffers";
import { ProgramCards } from "@/app/canvas/ProgramCards";
import { Experiences } from "@/app/canvas/Experiences";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { Arches } from "@/app/canvas/Arches";
import { Bands } from "@/app/canvas/Bands";
import { FindConstellation } from "@/app/canvas/FindConstellation";
import { Letter } from "@/app/canvas/Letter";
import { jsonLdScript, organizationLd, parseSiteUrl } from "@/app/seo";
import { siteUrl } from "@/app/site-url";
import { AccountDeletedNotice } from "@/features/account/account-deleted";
import membersGroup from "@/assets/photography/home/members-milk-roses.webp";
import { Photo } from "@/ui";

export const Route = createFileRoute("/")({
  head: () => {
    // Absolute URLs only: without a valid APP_URL there is no structured data at all.
    const site = parseSiteUrl(siteUrl());
    const scripts = site
      ? [jsonLdScript({
          "@context": "https://schema.org",
          "@graph": [organizationLd(site), { "@type": "WebSite", name: "The Women’s Collective", url: `${site}/`, publisher: { "@id": `${site}/#organization` } }],
        })]
      : [];
    return {
      meta: [
        { title: "The Women’s Collective — Brooklyn, Queens and Manhattan" },
        { name: "description", content: "A community for women building businesses, careers, creative work, and real relationships close to home in Brooklyn, Queens and Manhattan." },
        { property: "og:title", content: "The Women’s Collective — Brooklyn, Queens and Manhattan" },
        { property: "og:description", content: "Find your people, share what you do, and help someone else shine." },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary_large_image" },
      ],
      scripts,
    };
  },
  component: HomePage,
});

/* ── page ─────────────────────────────────────────────────────────────── */

function HomePage() {
  return (
    <AppPage className="sb-home">
      <AppNav />
      <main id="main" tabIndex={-1} className="outline-none">
        <AccountDeletedNotice />
        <Intro />
        <Constellations />
        <Members />
        <Experiences />
        <Program />
        <Past />
        <EventOffers />
        <Letter partner />
        <Arches />
        <Duo />
      </main>
      <AppFooter />
    </AppPage>
  );
}

/** What this is, in one line, before anything else (the canvas's Programme hides its hero; a newcomer needs the words). */
function Intro() {
  return (
    <div className="twc-sec twc-home-intro">
      <h1 className="twc-home-intro__h">Find your people. <i>Build what comes next.</i></h1>
      <p className="twc-home-intro__p">A local-first network of women in business, one neighborhood at a time. Each neighborhood group is a
        constellation: coffees, Zooms and happy hours with women who live near you.</p>
    </div>
  );
}

function Constellations() {
  return (
    <section id="constellations" aria-labelledby="constellations-title">
      <div className="twc-sec twc-sec--tight">
        <div className="twc-home-shead">
          <h2 id="constellations-title" className="twc-h3">Five <i>constellations</i></h2>
          <p className="twc-meta">Live<br />All five constellations</p>
        </div>
      </div>
      <FindConstellation H="h3" />
      <Bands />
    </section>
  );
}

/** "The women behind the collective", for everyone: whoever the roster shows members to gets eight of their cards, drawn
 *  anew every few hours (strip.ts); anyone else (or while it loads) the prototype's group photo, which names no one. */
function Members() {
  const { data } = useQuery(rosterQuery);
  const signedOut = useQuery(viewerQuery).data?.signedIn === false;
  const [draw] = useState(currentDraw); // kept while she is on the page, so no card changes under her
  const slider = useRef<HTMLDivElement>(null);
  const members = stripMembers(data?.members ?? [], draw);
  return (
    <section className="twc-members" aria-labelledby="members-title">
      {members.length > 0 && (
        <ProfileSlider ref={slider} label="Members of the collective" arrows={members.length > 1}>
          {members.map((m, i) => <ProfileCard key={m.photo} m={m} no={i + 1} H="p" signedOut={signedOut} />)}
        </ProfileSlider>
      )}
      <div className="twc-members__words">
        <h2 id="members-title" className="twc-members__title">
          <span className="twc-members__stagger">The women behind the</span>
          <span className="twc-members__giant">collective</span>
        </h2>
        <p className="twc-members__aside">A constellation of talent, ambition, and local connections. Meet the women shaping our community.<br />
          <Link to="/directory" className="twc-hit">Open the directory <span aria-hidden>→</span></Link></p>
      </div>
      {!members.length && (
        <figure className="twc-members__fig">
          <Photo src={membersGroup} alt="Members of the Collective together in the garden at Milk & Roses under string lights" loading="lazy" decoding="async" className="twc-members__photo" />
          <figcaption className="twc-members__cap">Milk &amp; Roses Event, April 26</figcaption>
        </figure>
      )}
    </section>
  );
}

function Program() {
  // The public calendar the events page reads, in the browser only: the home page has no loader.
  const { data, isPending } = useQuery(calProgramQuery());
  const events = data?.events ?? [];
  // Nothing while it loads; with no dates, one line under the tiles instead of an empty section.
  if (isPending) return null;
  if (!events.length) {
    return (
      <p className="twc-sec twc-home-next">New dates are posted as they’re announced. <Link to="/events" className="twc-inlink">See the calendar</Link></p>
    );
  }
  // As the events page's head: the month only when every upcoming event is in it.
  const month = upcomingSpan(events, data!.total)?.month;
  return (
    <section aria-labelledby="program-title">
      <div className="twc-sec twc-prog__head">
        <div className="twc-shead twc-shead--meta">
          <h2 id="program-title" className="twc-h2">{month ? <>Program, <i>{monthName(month)}</i></> : <>Upcoming <i>events</i></>}</h2>
          <p className="twc-meta">Season<br />Winter 2026–27</p>
          <p className="twc-meta">Members<br />Zooms, coffees and happy hours included</p>
        </div>
      </div>
      <ProgramCards events={events} />
      <p className="twc-prog__more"><Link to="/events" className="twc-btn">See the calendar</Link></p>
    </section>
  );
}

/** The newest past events, the flyer wall of /events cut to six (owner's request, 2026-12-20): Cal's past events laid
 *  among the ones kept from before it, so a Cal outage still leaves the kept ones; the rest are one link away. */
const HOME_PAST = 6;
function Past() {
  const query = calEventsQuery({ tab: "past", take: HOME_PAST });
  // Behind the PIN's open home the calendar isn't asked (as for the program); the kept events still show.
  const { data } = useQuery({ ...query, retry: false, enabled: !pinlessOn() });
  const past = pastEvents(data?.events ?? [], data?.total ?? 0);
  const shown = past.shown.slice(0, HOME_PAST);
  if (!shown.length) return null;
  return (
    <section aria-labelledby="past-title" className="twc-sec">
      <div className="twc-shead">
        <h2 id="past-title" className="twc-h2">Past <i>events</i></h2>
        <p className="twc-meta max-[1101px]:hidden">Where we’ve been<br />{past.total === 1 ? "1 gathering" : `${past.total} gatherings`} so far</p>
      </div>
      <PastEvents events={shown} />
      <p className="twc-prog__more"><Link to="/events" className="twc-btn">See all past events</Link></p>
    </section>
  );
}
