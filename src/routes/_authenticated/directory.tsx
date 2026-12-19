// The signed-in directory (DESIGN.md "Member directory"): the canvas's `directory()` as the Claude version draws it
// (owner's request, 2026-12-18) — its page head, the search, the constellation and neighborhood selects and the industry
// pills, the people grid (Business members first, as the server sends them) beside the constellation map. View profile, a
// portrait or a map star opens her profile in the page's one dialog. Members and admins read the real directory
// (`lexiconDirectoryQuery`); anyone else signed in sees only a notice (owner's decision, 2026-12-01: members only, behind
// the preview's PIN too).
import * as React from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppPage } from "@/app/layout/AppLayout";
import { AirShell } from "@/features/account/AirShell";
import { matchesSearch } from "@/features/admin/format";
import { conName, type ConId } from "@/features/directory/constellations";
import { DirectoryFilters } from "@/features/directory/DirectoryFilters";
import { DirectoryMap } from "@/features/directory/DirectoryMap";
import { People, ProfileDialog } from "@/features/directory/directory-people";
import { industriesOf } from "@/features/directory/industries";
import { badgesOf } from "@/features/directory/lexicon-text";
import { memberBadgesQuery } from "@/features/badges/queries";
import type { LexiconCard as Card } from "@/features/directory/lexicon-shape";
import { lexiconDirectoryQuery } from "@/features/lexicon/queries";
import { profileQuery, viewerQuery, proofNeeded } from "@/features/members/queries";
import { LockedWording } from "@/features/membership/LockedWording";
import { lockedWording, tierHas } from "@/features/membership/plans";
import { AdminProofSlot, Locked } from "@/features/account/shared";
import { Button, Empty, Loading, LoadError, Notice, Skeleton } from "@/ui";

export const Route = createFileRoute("/_authenticated/directory")({
  head: () => ({
    meta: [
      { title: "Members — The Women’s Collective" },
      { name: "description", content: "The member directory: one card for every member across Brooklyn, Queens and Manhattan." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: DirectoryPage,
});

function DirectoryPage() {
  const { user } = Route.useRouteContext();
  const own = useQuery(profileQuery(user.id)).data;
  const viewer = useQuery(viewerQuery);
  // Admins read the directory like approved members. It is members-only (owner's decisions, 2026-11-24 and
  // 2026-12-01): anyone else signed in (pending, declined) gets a notice and no card from any source.
  const locked = viewer.data?.locked?.directory;
  const member = (viewer.data?.member === true || viewer.data?.admin === true) && !locked;
  const proof = proofNeeded(viewer.data);
  const outsider = viewer.isSuccess && !member;
  const list = useQuery({ ...lexiconDirectoryQuery, enabled: member });
  const badges = useQuery({ ...memberBadgesQuery, enabled: member }).data;
  // The server's order: Business and Nonprofit first (placed first in search, spec §8), each group in catalogue order.
  const all: Card[] = React.useMemo(() => (member ? list.data ?? [] : []), [member, list.data]);

  const [con, setCon] = React.useState<ConId | "all">("all");
  const [hood, setHood] = React.useState("");
  const [industry, setIndustry] = React.useState("All");
  const [query, setQuery] = React.useState("");
  const [openKey, setOpenKey] = React.useState<string | null>(null);

  const inCon = all.filter((p) => con === "all" || p.constellation === con);
  const count = (name: string) => inCon.filter((p) => p.neighborhood === name).length;
  const hoods = [...new Set(inCon.map((p) => p.neighborhood).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const shown = inCon.filter((p) => (!hood || p.neighborhood === hood) && (industry === "All" || p.industry === industry)
    && matchesSearch(query, [p.name, p.role, p.business, p.specialty, p.industry, p.line, p.neighborhood, p.constellation && conName(p.constellation), p.currently, p.back.lookingFor, p.back.promotion, ...p.back.answers.map((a) => a.text)]));
  const open = all.find((p) => p.key === openKey) ?? null;
  const chooseCon = (next: ConId | "all") => { setCon(next); setHood(""); };
  const everyone = () => { chooseCon("all"); setIndustry("All"); setQuery(""); };

  const loading = viewer.isPending || (member && list.isPending);
  const failed = viewer.isError || list.isError;
  const lead = member
    ? "Search members in all five constellations: a designer in North Brooklyn, a wellness practitioner in Western Queens."
    : "The women of the Collective, across Brooklyn, Queens and Manhattan.";

  return (
    <AppPage trail={false}>
      <AirShell
        page="/directory" waiting={loading} admin={viewer.data?.admin === true} declined={own?.profile.status === "declined"} name={own?.profile.full_name || user.name || user.email}
        avatar={own?.avatarUrl} catalogueNumber={own?.profile.status === "approved" ? own.profile.catalogue_number : null}
      >
        <main id="main" tabIndex={-1} className="outline-none">
          <section className="twc-phd">
            <div>
              <span className="twc-eyebrow">Directory &amp; map</span>
              <h1><span className="whitespace-nowrap">Women-owned,</span> <i>nearby</i></h1>
              <p className="twc-lede">{lead}</p>
            </div>
          </section>

          <section className="air-sec">
            {outsider && (
              proof ? <AdminProofSlot state={proof} /> : locked ? (
                <Notice icon="lock" className="mb-8 text-sm"><p><LockedWording text={locked} /></p></Notice>
              ) : (
                // Before she is welcomed in: the one locked slot, with /join only when she has no application (UX audit LCK-01).
                <Locked applied={own?.hasApplication !== false} declined={viewer.data.declined} line={lockedWording("none", "directory")} />
              )
            )}
            {failed ? (
              <LoadError message="We couldn’t load the member directory right now." onRetry={() => (viewer.isError ? viewer.refetch() : list.refetch())} />
            ) : viewer.isPending ? (
              // Until we know who is looking, one quiet line: the cards' skeleton only for a member, so a non-member's
              // page doesn't draw six cards and then fold them into one line (UX audit LCK-02). Hers load inside the
              // page's own columns, the filters and the map already in place, so nothing moves when they come.
              <Loading>Loading the directory…</Loading>
            ) : outsider ? null : (
              <div className="dir-cols">
                <div className="min-w-0">
                  <DirectoryFilters
                    query={query} onQuery={setQuery} con={con} onCon={chooseCon} hood={hood} onHood={setHood} hoods={hoods.map((name) => ({ name, count: count(name) }))}
                    industry={industry} onIndustry={setIndustry} industries={industriesOf(all)} shown={shown.length} total={all.length} loading={loading}
                  />
                  {loading ? (
                    <Skeleton shape="card" count={6} label="Loading members…" className="dir-skel" />
                  ) : shown.length === 0 ? (
                    <Empty title={all.length === 0 ? "No one is listed yet." : "No members match yet."}
                      action={all.length > 0 && <Button variant="outline" size="compact" onClick={everyone}>Show everyone</Button>}>
                      {all.length === 0 ? "Members choose whether they appear here. Check back soon." : "Try another name, specialty, industry or neighborhood."}
                    </Empty>
                  ) : (
                    <People key={[con, hood, industry, query.trim()].join("|")} people={shown} closing={!query.trim()} onOpen={setOpenKey} />
                  )}
                </div>
                <DirectoryMap
                  con={con} onCon={chooseCon} onPin={setOpenKey}
                  pins={all.filter((p) => p.constellation).map((p) => ({ key: p.key, name: p.name, hood: p.neighborhood, con: p.constellation!, caption: [p.role, p.business].filter(Boolean).join(", "), business: tierHas(p.tier, "goldRibbon") }))}
                />
              </div>
            )}
          </section>
          <ProfileDialog card={open} badges={open ? badgesOf(badges, open.key) : undefined} own={!!open && open.catalogueNumber === own?.profile.catalogue_number} onClose={() => setOpenKey(null)} />
        </main>
      </AirShell>
    </AppPage>
  );
}
