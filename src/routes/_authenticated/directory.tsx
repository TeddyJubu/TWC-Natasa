// The signed-in directory (DESIGN.md "Member directory"): the canvas's `directory()` — its page head, the search,
// constellation and neighborhood filters, a sheet of Lexicon cards (Nataša's spec §2: each turns over to her answers
// and Learn more / Say hi; Business members first) beside the constellation map, whose star opens her card in the
// page's one dialog. Members and admins read the real directory (`lexiconDirectoryQuery`); anyone else signed in
// sees only a notice (owner's decision, 2026-12-01: members only, behind the preview's PIN too).
import * as React from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { cn, SelectControl } from "@/index";
import { AppPage } from "@/app/layout/AppLayout";
import { EmptySlot, InlineError } from "@/app/layout/app-ui";
import { fieldClass, ring, secondaryButton } from "@/app/layout/app-classes";
import { AirShell } from "@/features/account/AirShell";
import { matchesSearch } from "@/features/admin/format";
import { CONSTELLATIONS, conName, type ConId } from "@/features/directory/constellations";
import { DirectoryMap } from "@/features/directory/DirectoryMap";
import { CardDialog } from "@/features/directory/directory-people";
import { CardDeck, LexiconCard } from "@/features/directory/LexiconCard";
import { badgesOf } from "@/features/directory/lexicon-text";
import { memberBadgesQuery } from "@/features/badges/queries";
import type { LexiconCard as Card } from "@/features/directory/lexicon-shape";
import { lexiconDirectoryQuery } from "@/features/lexicon/queries";
import { profileQuery, viewerQuery } from "@/features/members/queries";
import { LockedWording } from "@/features/membership/LockedWording";
import { FilterPills, Pager } from "@/ui";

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
  const conId = React.useId();

  const inCon = all.filter((p) => con === "all" || p.constellation === con);
  const count = (name: string) => inCon.filter((p) => p.neighborhood === name).length;
  const hoods = [...new Set(inCon.map((p) => p.neighborhood).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const shown = inCon.filter((p) => (hood === "All" || p.neighborhood === hood)
    && matchesSearch(query, [p.name, p.role, p.business, p.neighborhood, p.constellation && conName(p.constellation), p.currently, p.back.lookingFor, p.back.promotion, ...p.back.answers.map((a) => a.text)]));
  const pages = Math.max(1, Math.ceil(shown.length / SHEET_SIZE));
  const sheet = shown.slice(page * SHEET_SIZE, page * SHEET_SIZE + SHEET_SIZE);
  const open = all.find((p) => p.key === openKey) ?? null;
  const filter = (next: () => void) => { next(); setPage(0); };
  const chooseCon = (next: ConId | "all") => filter(() => { setCon(next); setHood("All"); });

  const loading = viewer.isPending || (member && list.isPending);
  const failed = viewer.isError || list.isError;
  const lead = member
    ? `Search ${all.length || "no"} ${all.length === 1 ? "member" : "members"} across Brooklyn, Queens and Manhattan: a designer in Greenpoint, a bookkeeper in Astoria.`
    : "The women of the Collective, across Brooklyn, Queens and Manhattan.";

  return (
    <AppPage trail={false}>
      <AirShell
        page="/directory" admin={viewer.data?.admin === true} declined={own?.profile.status === "declined"} name={own?.profile.full_name || user.name || user.email}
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
              locked ? (
                <p className="twc-notice mb-8 text-sm"><LockedWording text={locked} /></p>
              ) : viewer.data.declined ? (
                <div className="twc-notice mb-8 text-sm">
                  <p>The directory is for members, and your application wasn’t approved.</p>
                  <Link to="/contact" className={cn("air-link self-start max-sm:inline-flex max-sm:min-h-11 max-sm:items-center", ring)}>Have a question? Contact us</Link>
                </div>
              ) : (
                <p className="twc-notice mb-8 text-sm">The directory is for members. It unlocks once you’re welcomed in.</p>
              )
            )}
            {failed ? (
              <InlineError message="We couldn’t load the member directory right now." onRetry={() => void (viewer.isError ? viewer.refetch() : list.refetch())} />
            ) : loading ? (
              <p role="status" className="text-sm text-app-muted">Loading members…</p>
            ) : outsider ? null : (
              <div className="dir-cols">
                <div className="min-w-0">
                  <div className="dir-bar">
                    <label className="dir-search">
                      <span className="sr-only">Search members</span>
                      <input type="search" value={query} onChange={(e) => filter(() => setQuery(e.target.value))} placeholder="Name, business or neighborhood" className={fieldClass} autoComplete="off" spellCheck={false} />
                    </label>
                    <div className="dir-hood">
                      <label htmlFor={conId} className="dir-hood-l">Constellation</label>
                      <SelectControl id={conId} value={con} onValueChange={(next) => chooseCon(next as ConId | "all")} className={cn("dir-select", ring)}>
                        <option value="all">All five constellations</option>
                        {CONSTELLATIONS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </SelectControl>
                    </div>
                    <FilterPills label="Filter by neighborhood" size="xs" scrolls className="basis-full" value={hood} onChange={(name) => filter(() => setHood(name))}
                      options={["All", ...hoods].map((name) => ({ value: name, label: name, count: name === "All" ? inCon.length : count(name) }))} />
                  </div>

                  {/* Announced, so a search or filter says what it found (the grid itself changes silently). */}
                  <div className="dir-count">
                    <p aria-live="polite">{shown.length < all.length ? `${shown.length} of ${all.length} match` : `${all.length} ${all.length === 1 ? "member" : "members"}`}</p>
                    {/* Below 901px the map follows the people instead of standing beside them. */}
                    <a href="#directory-map" className={cn("dir-tomap", ring)}>Map <span aria-hidden>↓</span></a>
                  </div>
                  {sheet.length === 0 ? (
                    <EmptySlot>
                      <p className="air-empty-title">{all.length === 0 ? "No one is listed yet." : "No members match yet."}</p>
                      <p>{all.length === 0 ? "Members choose whether they appear here. Check back soon." : "Try another name, business or neighborhood."}</p>
                      {all.length > 0 && (
                        <button type="button" onClick={() => filter(() => { setCon("all"); setHood("All"); setQuery(""); })} className={cn(secondaryButton, "mt-3")}>Show everyone</button>
                      )}
                    </EmptySlot>
                  ) : (
                    <CardDeck key={page} label={`Members, page ${page + 1}`}>
                      {sheet.map((p) => <LexiconCard key={p.key} card={p} headingLevel={2} badges={badgesOf(badges, p.key)} />)}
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
