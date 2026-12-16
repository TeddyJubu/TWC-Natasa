// The signed-in directory (DESIGN.md "Member directory"): the canvas's `directory()` — its page head, the search,
// constellation and neighborhood filters, a sheet of Lexicon cards (Nataša's spec §2: each turns over to her answers
// and Learn more / Say hi; Business members first) beside the constellation map, whose star opens her card in the
// page's one dialog. Members and admins read the real directory (`lexiconDirectoryQuery`); anyone else signed in
// sees only a notice (owner's decision, 2026-12-01: members only, behind the preview's PIN too).
import * as React from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppPage } from "@/app/layout/AppLayout";
import { AirShell } from "@/features/account/AirShell";
import { matchesSearch } from "@/features/admin/format";
import { conName, type ConId } from "@/features/directory/constellations";
import { DirectoryFilters } from "@/features/directory/DirectoryFilters";
import { DirectoryMap } from "@/features/directory/DirectoryMap";
import { CardDialog } from "@/features/directory/directory-people";
import { CardDeck, LexiconCard, MoreMembersCard } from "@/features/directory/LexiconCard";
import { badgesOf } from "@/features/directory/lexicon-text";
import { memberBadgesQuery } from "@/features/badges/queries";
import type { LexiconCard as Card } from "@/features/directory/lexicon-shape";
import { lexiconDirectoryQuery } from "@/features/lexicon/queries";
import { profileQuery, viewerQuery } from "@/features/members/queries";
import { LockedWording } from "@/features/membership/LockedWording";
import { lockedWording } from "@/features/membership/plans";
import { Locked } from "@/features/account/shared";
import { Button, Empty, Loading, LoadError, Notice, Pager, Skeleton } from "@/ui";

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

/** Cards on one page. */
const SHEET_SIZE = 12;

function DirectoryPage() {
  const { user } = Route.useRouteContext();
  const own = useQuery(profileQuery(user.id)).data;
  const viewer = useQuery(viewerQuery);
  // Admins read the directory like approved members. It is members-only (owner's decisions, 2026-11-24 and
  // 2026-12-01): anyone else signed in (pending, declined) gets a notice and no card from any source.
  const locked = viewer.data?.locked?.directory;
  const member = (viewer.data?.member === true || viewer.data?.admin === true) && !locked;
  const outsider = viewer.isSuccess && !member;
  const list = useQuery({ ...lexiconDirectoryQuery, enabled: member });
  const badges = useQuery({ ...memberBadgesQuery, enabled: member }).data;
  // The server's order: Business and Nonprofit first (placed first in search, spec §8), each group in catalogue order.
  const all: Card[] = React.useMemo(() => (member ? list.data ?? [] : []), [member, list.data]);

  const [con, setCon] = React.useState<ConId | "all">("all");
  const [hood, setHood] = React.useState("All");
  const [query, setQuery] = React.useState("");
  const [page, setPage] = React.useState(0);
  const [openKey, setOpenKey] = React.useState<string | null>(null);

  const inCon = all.filter((p) => con === "all" || p.constellation === con);
  const count = (name: string) => inCon.filter((p) => p.neighborhood === name).length;
  const hoods = [...new Set(inCon.map((p) => p.neighborhood).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const shown = inCon.filter((p) => (hood === "All" || p.neighborhood === hood)
    && matchesSearch(query, [p.name, p.role, p.business, p.specialty, p.neighborhood, p.constellation && conName(p.constellation), p.currently, p.back.lookingFor, p.back.promotion, ...p.back.answers.map((a) => a.text)]));
  const pages = Math.max(1, Math.ceil(shown.length / SHEET_SIZE));
  const sheet = shown.slice(page * SHEET_SIZE, page * SHEET_SIZE + SHEET_SIZE);
  const open = all.find((p) => p.key === openKey) ?? null;
  const filter = (next: () => void) => { next(); setPage(0); };
  const chooseCon = (next: ConId | "all") => filter(() => { setCon(next); setHood("All"); });

  const loading = viewer.isPending || (member && list.isPending);
  const failed = viewer.isError || list.isError;
  const lead = member
    ? "Search members in all five constellations: a designer in North Brooklyn, a wellness practitioner in Western Queens."
    : "The women of the Collective, across Brooklyn, Queens and Manhattan.";

  return (
    <AppPage trail={false}>
      <AirShell
        page="/directory" admin={viewer.data?.admin === true} declined={own?.profile.status === "declined"} name={own?.profile.full_name || user.name || user.email}
        avatar={own?.avatarUrl} catalogueNumber={own?.profile.status === "approved" ? own.profile.catalogue_number : null}
      >
        {/* A screen tall, as /feed and the member frame are, so the footer is never in view while "Loading…" gives way to
            the locked slot or the page (UX audit NEW-2: the footer moved, CLS up to 0.10 on a phone). */}
        <main id="main" tabIndex={-1} className="min-h-svh outline-none">
          <section className="twc-phd">
            <div>
              <span className="twc-eyebrow">Directory &amp; map</span>
              <h1><span className="whitespace-nowrap">Women-owned,</span> <i>nearby</i></h1>
              <p className="twc-lede">{lead}</p>
            </div>
          </section>

          <section className="air-sec">
            {outsider && (
              locked ? (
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
              // page doesn't draw six cards and then fold them into one line (UX audit LCK-02).
              <Loading>Loading the directory…</Loading>
            ) : loading ? (
              <Skeleton shape="card" count={6} label="Loading members…" className="dir-skel" />
            ) : outsider ? null : (
              <div className="dir-cols">
                <div className="min-w-0">
                  <DirectoryFilters
                    query={query} onQuery={(next) => filter(() => setQuery(next))} con={con} onCon={chooseCon} hood={hood} onHood={(name) => filter(() => setHood(name))}
                    hoods={hoods.map((name) => ({ name, count: count(name) }))} inCon={inCon.length} shown={shown.length} total={all.length}
                  />
                  {sheet.length === 0 ? (
                    <Empty title={all.length === 0 ? "No one is listed yet." : "No members match yet."}
                      action={all.length > 0 && <Button variant="outline" size="compact" onClick={() => filter(() => { setCon("all"); setHood("All"); setQuery(""); })}>Show everyone</Button>}>
                      {all.length === 0 ? "Members choose whether they appear here. Check back soon." : "Try another name, specialty or neighborhood."}
                    </Empty>
                  ) : (
                    <CardDeck key={page} label={`Members, page ${page + 1}`}>
                      {sheet.map((p) => <LexiconCard key={p.key} card={p} headingLevel={2} badges={badgesOf(badges, p.key)} />)}
                      {/* The canvas's closing card, at the end of the last page; a search shows only who it found. */}
                      {page === pages - 1 && !query.trim() && <MoreMembersCard />}
                    </CardDeck>
                  )}
                  {pages > 1 && (
                    <Pager label="Directory pages" atStart={page === 0} atEnd={page >= pages - 1} onPrev={() => setPage(page - 1)} onNext={() => setPage(page + 1)} className="dir-pager">
                      <p>
                        <span aria-live="polite">Page {page + 1} of {pages}</span>
                        {/* On a phone the page is a row to swipe, which doesn't show how many it holds. */}
                        <small className="dir-pager-n">{sheet.length > 1 && `${page * SHEET_SIZE + 1}–`}{page * SHEET_SIZE + sheet.length} of {shown.length}</small>
                      </p>
                    </Pager>
                  )}
                </div>
                <DirectoryMap
                  con={con} onCon={chooseCon} onPin={setOpenKey}
                  pins={all.filter((p) => p.constellation).map((p) => ({ key: p.key, name: p.name, hood: p.neighborhood, con: p.constellation!, caption: [p.role, p.business].filter(Boolean).join(", ") }))}
                />
              </div>
            )}
          </section>
          <CardDialog card={open} badges={open ? badgesOf(badges, open.key) : undefined} onClose={() => setOpenKey(null)} />
        </main>
      </AirShell>
    </AppPage>
  );
}
