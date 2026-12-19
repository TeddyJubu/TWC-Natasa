// /directory for someone signed out (DESIGN.md "Member directory"), as the Claude export draws it (owner's request,
// 2026-12-19): the page head, the people beside the constellation map, the way to log in, the invite to be listed and the
// Star dictionary. Everyone here comes from the roster read and nothing else (`rosterQuery`; roster.server.ts decides:
// anyone past the PIN while it is on, nobody once it is lifted), read in the browser, so no member is in the server's HTML.
// A card shows only those facts and leads to sign-in: the export's View profile is left out, since her profile, her page
// and her portrait under /media/avatars stay members-only. With nobody to show, the page says whom it is for instead.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { JOIN_HREF, JoinButton } from "@/app/layout/twc";
import { StarDictionary } from "@/app/canvas/StarDictionary";
import { previewOn } from "@/app/site-preview";
import { matchesSearch } from "@/features/admin/format";
import { rosterQuery, type Roster } from "@/features/roster/queries";
import { Button, ButtonLink, Empty, Flag, QueryGate, Skeleton, TextLink } from "@/ui";
import { conName, conOfShort, type ConId } from "./constellations";
import { DirectoryFilters } from "./DirectoryFilters";
import { DirectoryMap } from "./DirectoryMap";
import { MoreMembersCard, PersonCard, type Person } from "./directory-people";
import { industriesOf } from "./industries";

/** Signing in from here comes back here. */
const LOG_IN = { to: "/auth", search: { next: "/directory" } } as const;

type Listed = Person & { key: string; constellation: ConId; industry?: string };

/** The roster's people as this page's cards. The founder alone (named by consent, with no photo or neighborhood) is no
 *  directory: without another member there is nobody to list. */
function listed(roster: Roster | undefined): Listed[] {
  const members = roster?.members ?? [];
  if (!members.some((m) => !m.founder)) return [];
  return members.map((m, i) => ({
    key: `${i}-${m.photo}`, name: m.name, role: m.role ?? "", business: m.business ?? "", neighborhood: m.hood, constellation: conOfShort(m.constellation),
    image: m.photo || undefined, line: m.line, industry: m.industry, founder: m.founder ? true : undefined, founding: m.founding,
  }));
}

export function VisitorDirectory() {
  const roster = useQuery(rosterQuery);
  const people = React.useMemo(() => listed(roster.data), [roster.data]);
  // Nobody to show: known from the answer, and expected before it once the PIN is lifted, so the page opens as it stays.
  const shut = roster.data ? people.length === 0 : !previewOn();
  return (
    <AppPage>
      <AppNav />
      <main id="main" tabIndex={-1} className="outline-none">
        <section className="twc-phd">
          <div className="min-w-0">
            <span className="twc-eyebrow">Directory &amp; map</span>
            <h1 className="twc-display"><span className="whitespace-nowrap">Women-owned,</span> <i>nearby</i></h1>
            <p className="twc-lede">{shut ? "The women of the Collective, across Brooklyn, Queens and Manhattan." : "Find a bookkeeper in Astoria or a ceramicist in Greenpoint."}</p>
          </div>
          <Flag className="justify-self-start">Contact details are for members</Flag>
        </section>
        <section className="twc-sec twc-sec--tight">
          <QueryGate query={roster} what="the directory" wait={shut ? <MembersOnly /> : <PeopleAndMap people={[]} loading />}>
            {shut ? <MembersOnly /> : <PeopleAndMap people={people} />}
          </QueryGate>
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

function MembersOnly() {
  return (
    <div className="dir-shut">
      <h2 className="twc-h3">The directory is for <i>members</i></h2>
      <p className="twc-lede">Members find each other here, by name, business or neighborhood, beside a map of the five constellations.</p>
      <ButtonLink {...LOG_IN}>Log in to access the full directory</ButtonLink>
    </div>
  );
}

function PeopleAndMap({ people, loading = false }: { people: Listed[]; loading?: boolean }) {
  const [con, setCon] = React.useState<ConId | "all">("all");
  const [industry, setIndustry] = React.useState("All");
  const [query, setQuery] = React.useState("");
  const shown = people.filter((p) => (con === "all" || p.constellation === con) && (industry === "All" || p.industry === industry)
    && matchesSearch(query, [p.name, p.role, p.business, p.industry, p.line, p.neighborhood, conName(p.constellation)]));
  const everyone = () => { setCon("all"); setIndustry("All"); setQuery(""); };
  return (
    <div className="dir-cols">
      <div className="min-w-0">
        <DirectoryFilters query={query} onQuery={setQuery} con={con} onCon={setCon} industry={industry} onIndustry={setIndustry} industries={industriesOf(people)}
          shown={shown.length} total={people.length} loading={loading} />
        {loading ? (
          <Skeleton shape="card" count={6} label="Loading members…" className="dir-skel" />
        ) : shown.length === 0 ? (
          <Empty title="No members match yet." action={<Button variant="outline" size="compact" onClick={everyone}>Show everyone</Button>}>
            Try another name, specialty, industry or neighborhood.
          </Empty>
        ) : (
          <ul aria-label="Members" className="dir-people">
            {shown.map((p) => (
              <li key={p.key}>
                <PersonCard card={p}>
                  <TextLink {...LOG_IN} look="quiet" className="twc-hit dcard-login">Log in for more<span className="sr-only"> about {p.name}</span></TextLink>
                </PersonCard>
              </li>
            ))}
            {!query.trim() && (
              <li>
                <MoreMembersCard><TextLink to={JOIN_HREF} look="quiet" className="twc-hit dcard-view">Join the Collective <span aria-hidden>→</span></TextLink></MoreMembersCard>
              </li>
            )}
          </ul>
        )}
        <div className="dir-more flex justify-center"><ButtonLink {...LOG_IN}>Log in to access the full directory</ButtonLink></div>
      </div>
      <DirectoryMap con={con} onCon={setCon}
        pins={people.map((p) => ({ key: p.key, name: p.name, hood: p.neighborhood, con: p.constellation, caption: [p.role, p.business].filter(Boolean).join(", ") }))} />
    </div>
  );
}
