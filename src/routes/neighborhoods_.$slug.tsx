import * as React from "react";
import { Link, createFileRoute, notFound } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { JoinButton } from "@/app/layout/twc";
import { viewerQuery } from "@/features/members/queries";
import { lexiconDirectoryQuery } from "@/features/lexicon/queries";
import { CONSTELLATIONS } from "@/app/canvas/constellations";
import { CONSTELLATIONS as CONS } from "@/features/directory/constellations";
import { CardDeck, EmptySeatCard, LexiconCard } from "@/features/directory/LexiconCard";
import { badgesOf } from "@/features/directory/lexicon-text";
import { memberBadgesQuery } from "@/features/badges/queries";
import { conOf } from "@/features/directory/people";
import { eventsQuery } from "@/features/events/queries";
import { eventWhen } from "@/features/events/format";
import { fetchNeighborhoods, type Neighborhood } from "@/features/neighborhoods/queries";
import { hasColor, textOn } from "@/features/neighborhoods/tone";
import { neighborhoodPhoto } from "@/features/neighborhoods/photos";
import { HoodLogo } from "@/features/neighborhoods/HoodLogo";
import { areaOfPlace } from "@/features/applications/schema";
import { NOT_FOUND_TITLE, breadcrumbLd, canonicalTags, jsonLdScript, parseSiteUrl } from "@/app/seo";
import { siteUrl } from "@/app/site-url";
import { LockedWording } from "@/features/membership/LockedWording";
import { tierHas } from "@/features/membership/plans";
import { BackLink, Chip, QueryGate } from "@/ui";

export const Route = createFileRoute("/neighborhoods_/$slug")({
  // Unknown or inactive slugs are a real 404. No member data: her neighbors are members-only, loaded in the browser.
  loader: async ({ context, params }) => {
    const hood = (await fetchNeighborhoods(context.queryClient)).find((n) => n.slug === params.slug && n.active);
    if (!hood) throw notFound();
    return { hood };
  },
  head: ({ loaderData }) => {
    // No such neighborhood: the page is the not-found one, and so is its title.
    if (!loaderData) return { meta: [{ title: NOT_FOUND_TITLE }, { name: "robots", content: "noindex" }] };
    const name = loaderData?.hood.name;
    const title = `${name ?? "Neighborhood"} — The Women’s Collective`;
    const description = `The Women’s Collective in ${name ?? "your neighborhood"}: one corner of our constellation, with events close to home.`;
    const raw = siteUrl();
    const site = parseSiteUrl(raw);
    const path = loaderData ? `/neighborhoods/${loaderData.hood.slug}` : undefined;
    const canonical = path ? canonicalTags(raw, path) : { meta: [], links: [] };
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary_large_image" },
        ...canonical.meta,
      ],
      links: canonical.links,
      scripts: site && path && name
        ? [jsonLdScript({ "@context": "https://schema.org", ...breadcrumbLd(site, [["Home", "/"], ["Neighborhoods", "/neighborhoods"], [name, path]]) })]
        : [],
    };
  },
  component: NeighborhoodPage,
});

const MAX_EVENTS = 3;

function NeighborhoodPage() {
  const { hood } = Route.useLoaderData();
  const colored = hasColor(hood.color);
  const style = colored ? ({ "--hood": hood.color } as React.CSSProperties) : undefined;
  return (
    <AppPage>
      <AppNav />
      <main id="main" tabIndex={-1} className="outline-none" style={style}>
        <div className="px-(--twc-gut) py-1.5">
          <BackLink to="/neighborhoods" look="caps">All neighborhoods</BackLink>
        </div>
        <Hero hood={hood} />
        <Members hood={hood} />
        <Gatherings hood={hood} />
        <section className="twc-panel twc-panel--wide twc-c-stone border-t border-sb-ink">
          <h2>Live or work in {hood.name}?</h2>
          <p className="copy">There is room in this constellation. Introduce yourself and meet the neighbors already here.</p>
          <JoinButton />
        </section>
      </main>
      <AppFooter />
    </AppPage>
  );
}

/** The band opened onto its sheet: the name on the neighborhood's colour, then its photo in a frame; without a
 *  photo, its mark (never a stand-in photo). */
function Hero({ hood }: { hood: Neighborhood }) {
  const photo = neighborhoodPhoto(hood.slug);
  const colored = hasColor(hood.color);
  const tone = colored ? textOn(hood.color) : undefined;
  const area = areaOfPlace(hood.name);
  // The card's body copy is small text: it stays on the color only where that reaches 4.5:1, else on paper.
  const cardOnColor = tone !== undefined && tone.ratio >= 4.5;
  return (
    <section
      aria-labelledby="hood-title"
      className={cn(
        "twc-hood-hero",
        colored ? "bg-(--hood)" : "border-[1.5px] border-dashed border-sb-ink/35 bg-sb-cream",
        tone?.text === "paper" ? "text-sb-paper" : "text-sb-ink",
      )}
    >
      <div
        className={cn(
          "twc-hood-hero__card",
          cardOnColor ? "bg-(--hood) px-0 max-sm:py-0" : "bg-sb-paper shadow-[inset_0_0_0_1px_var(--color-sb-ink)]",
          cardOnColor && tone.text === "paper" ? "text-sb-paper" : "text-sb-ink",
        )}
      >
        <Chip look="tag" className="self-start">{area ? area.name : "Neighborhood"}</Chip>
        <h1 id="hood-title">{hood.name}</h1>
        <p className="max-w-[44ch] text-[17px] max-sm:text-pretty">One corner of our constellation{area ? ` in ${area.name}` : ""}, with its own color and its own people.</p>
      </div>
      {photo ? (
        <figure className="twc-map twc-hood-hero__media">
          <img
            src={photo.src}
            srcSet={photo.srcSet}
            sizes="(min-width: 69rem) 404px, calc(100vw - 72px)"
            alt={area ? `${hood.name}, ${area.borough}` : hood.name}
            width={816}
            height={816}
            fetchPriority="high"
            className="object-cover"
          />
        </figure>
      ) : (
        <HoodLogo hood={hood} sizes="(min-width: 69rem) 128px, 72px" className="size-28 justify-self-end p-5 max-sm:order-first max-sm:size-20 max-sm:justify-self-start max-sm:p-3.5 lg:size-48 lg:p-8" />
      )}
    </section>
  );
}

/** Whether her constellation is still looking for its ambassadors: its status says "Ambassador wanted" (none does since 2026-12-16). */
const seatOpen = (hood: string) => {
  const con = conOf(hood);
  const name = con && CONS.find((c) => c.id === con)?.name;
  return { con, open: !!name && CONSTELLATIONS.some((c) => c.name === name && !c.live && /ambassador/i.test(c.status)) };
};

function Members({ hood }: { hood: Neighborhood }) {
  // The member directory is members-only (owner decision, 2026-11-24): visitors never see this section, and the
  // server's HTML never has it (the viewer is known only in the browser).
  const viewer = useQuery(viewerQuery);
  const member = viewer.data?.member === true || viewer.data?.admin === true;
  const cards = useQuery({ ...lexiconDirectoryQuery, enabled: member });
  const badges = useQuery({ ...memberBadgesQuery, enabled: member }).data;
  if (!member) return null;
  // Her constellation's ambassadors first, on the slightly bigger card (spec §2), then Business and Nonprofit (placed first, §8), then catalogue order.
  const rank = (c: { ambassador: boolean; tier: string }) => (c.ambassador ? 0 : tierHas(c.tier, "firstInSearch") ? 1 : 2);
  const here = (cards.data ?? []).filter((c) => c.neighborhood === hood.name).sort((a, b) => rank(a) - rank(b) || a.catalogueNumber - b.catalogueNumber);
  const seat = seatOpen(hood.name);
  const showSeat = seat.open && !here.some((c) => c.ambassador);
  // A Member reads her own constellation's members (src/server/reach.ts): elsewhere the page says so, never "no one".
  const beyond = !viewer.data?.admin && !viewer.data?.business && !viewer.data?.locked?.directory && (!seat.con || seat.con !== viewer.data?.constellation);
  return (
    <section aria-labelledby="hood-members" className="twc-sec">
      <div className="twc-shead">
        <h2 id="hood-members" className="twc-h2 min-w-0">Women building in {hood.name}</h2>
        <Link to="/directory" className="twc-link max-sm:-mt-3 max-sm:-mb-6 max-sm:flex max-sm:min-h-11 max-sm:w-fit max-sm:items-center max-sm:gap-1.5 font-plex text-xs uppercase tracking-[0.08em]">See them in the directory <span aria-hidden>→</span></Link>
      </div>
      <QueryGate query={cards} what="members">
        {beyond && here.length === 0 ? (
          <p className="text-[15px] text-sb-muted">You see the members of your own constellation. <LockedWording text="Business members see all five. Upgrade to Business." /></p>
        ) : here.length === 0 && !showSeat ? (
          <p className="text-[15px] text-sb-muted">No one from {hood.name} is listed in the directory yet.</p>
        ) : (
          <CardDeck label={`Members in ${hood.name}`}>
            {here.map((c) => <LexiconCard key={c.key} card={c} lead badges={badgesOf(badges, c.key)} />)}
            {showSeat && <EmptySeatCard con={seat.con} />}
          </CardDeck>
        )}
      </QueryGate>
    </section>
  );
}

function Gatherings({ hood }: { hood: Neighborhood }) {
  // Gatherings are members-only (the server checks); visitors get the way to the public gatherings page.
  const viewer = useQuery(viewerQuery);
  const member = viewer.data?.member === true || viewer.data?.admin === true;
  const events = useQuery({ ...eventsQuery, enabled: member });
  const here = (events.data ?? []).filter((e) => e.neighborhood === hood.name).slice(0, MAX_EVENTS);
  const across = <Link to="/events" className="twc-inlink max-sm:block max-sm:w-fit max-sm:py-3">See what’s happening across the collective{"\u00a0"}<span aria-hidden>→</span></Link>;
  const list = member && events.isSuccess && here.length > 0;
  return (
    <section aria-labelledby="hood-gatherings" className="twc-sec">
      <h2 id="hood-gatherings" className="twc-h2 mb-6">Coming up in {hood.name}</h2>
      {list ? (
        <ul className="twc-evs twc-evs--list twc-bleed pb-0">
          {here.map((e) => {
            const when = eventWhen(e.starts_at);
            return (
              <li key={e.id} className="twc-ev twc-c-butter">
                <h3>{e.title}</h3>
                <p className="twc-meta"><span>{when.month} {when.day}</span><span>{when.time}</span></p>
                <p className="twc-meta">
                  {e.location && <span>{e.location}</span>}
                  <Link to="/events" className="font-semibold max-sm:-mt-1.5 max-sm:-mb-3.5 max-sm:w-fit max-sm:py-3.5">Details <span aria-hidden>↗</span></Link>
                </p>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-sb-muted">
          {member && events.isSuccess
            ? <>Nothing on the {hood.name} calendar yet. {across}</>
            : member && events.isError
              ? <>We couldn’t load events right now. {across}</>
              : member && events.isPending
                ? <span role="status">Loading events…</span>
                : <>Members see what’s coming up in {hood.name} here. {across}</>}
        </p>
      )}
    </section>
  );
}
