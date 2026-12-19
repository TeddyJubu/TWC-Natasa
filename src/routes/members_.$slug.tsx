import { Link, createFileRoute, notFound, redirect, useLocation } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppPage } from "@/app/layout/AppLayout";
import { LoadFailedPage, NotFoundPage } from "@/app/layout/StatusPages";
import { ProfileShare } from "@/app/share/ProfileShare";
import { loaded, loadFailed, loadedData } from "@/app/loader-outcome";
import { CardDeck, LexiconCard } from "@/features/directory/LexiconCard";
import { badgesOf } from "@/features/directory/lexicon-text";
import { memberBadgesQuery } from "@/features/badges/queries";
import { LexiconProfile, type MonthState } from "@/features/directory/LexiconProfile";
import { profileMonthQuery } from "@/features/directory/queries";
import { lexiconProfileFn, meTooFn } from "@/features/lexicon/fns";
import { AirShell } from "@/features/account/AirShell";
import { sessionFn } from "@/features/auth/fns";
import { profileQuery, viewerQuery } from "@/features/members/queries";
import { ArticlesTab } from "@/features/articles/ArticlesTab";
import { ProfileSocials } from "@/features/directory/ProfileSocials";
import { GuestbookTab } from "@/features/guestbook/GuestbookTab";
import { guestbookQuery } from "@/features/guestbook/queries";
import { MarketTab } from "@/features/market/MarketTab";
import { marketTabQuery } from "@/features/market/queries";
import { PortfolioGallery } from "@/features/portfolio/PortfolioGallery";
import { memberPortfolioQuery } from "@/features/portfolio/queries";
import { IntroduceButton } from "@/features/introductions/IntroduceButton";
import { youBothSummaryQuery } from "@/features/lexicon-ai/queries";
import { BookCoffeeButton } from "@/features/coffee/BookCoffeeButton";
import { LeadForm } from "@/features/leads/LeadForm";
import { tierHas } from "@/features/membership/plans";
import { profileWeeklyQuery } from "@/features/weekly/queries";
import { mondayOf } from "@/features/weekly/weekly";
import { Breadcrumb } from "@/ui";

/**
 * /members/:slug ("rosa-diaz-12"): her Lexicon page (Nataša's spec §3), members-only (owner decision, 2026-11-24). The
 * server decides (lexiconProfile): a listed member's page, or her own, for approved members and admins, with only the
 * tabs that reader may see; null (404) for everyone else, so a visitor's HTML never carries a member. Signing in or out
 * re-runs the loader (the root invalidates the router), so the page follows the session. Never for search engines:
 * always noindex, no canonical and no structured data.
 */
export const Route = createFileRoute("/members_/$slug")({
  loader: ({ params }) => loaded(async () => {
    const page = await lexiconProfileFn({ data: { slug: params.slug } });
    if (!page) throw notFound();
    // The catalogue number finds her; an old or hand-typed name part moves to the current one.
    if (page.card.slug !== params.slug) throw redirect({ to: "/members/$slug", params: { slug: page.card.slug }, statusCode: 301 });
    return page;
  }),
  head: ({ loaderData }) => {
    if (!loaderData || loadFailed(loaderData)) return { meta: [{ name: "robots", content: "noindex" }] };
    const { card } = loaderData;
    const title = `${card.name} — The Women’s Collective`;
    const description = [card.role && card.business ? `${card.role} at ${card.business}` : card.role || card.business, card.neighborhood]
      .filter(Boolean).join(", ") || "A member of The Women’s Collective.";
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { name: "robots", content: "noindex" },
      ],
    };
  },
  component: MemberRoute,
  // A visitor gets the 404 every member page gives her; its Sign in comes back here.
  notFoundComponent: MemberNotFound,
});

function MemberNotFound() {
  return <NotFoundPage returnTo={useLocation().pathname} />;
}

/** The page, or the line that says it couldn't load (audit A-44). */
function MemberRoute() {
  return loadFailed(Route.useLoaderData()) ? <LoadFailedPage /> : <MemberPage />;
}

function MemberPage() {
  const profile = loadedData(Route.useLoaderData());
  const { card, neighbors } = profile;
  // "This month" is read only when the server gave her page that tab, i.e. this reader may see it.
  const hasMonth = profile.tabs.some((t) => t.id === "month");
  const monthQuery = useQuery({ ...profileMonthQuery(card.slug), enabled: hasMonth });
  const month: MonthState = monthQuery.isError ? { status: "error" } : monthQuery.isSuccess ? { status: "ok", events: monthQuery.data ?? [] } : { status: "pending" };
  // Only members and admins reach this page, so it wears the member header (AirShell, with its ConfirmHost for the
  // Guestbook's Delete and Remove), filled in from the reader's own session and profile, as /directory does.
  const me = useQuery({ queryKey: ["session"], queryFn: () => sessionFn(), retry: false }).data;
  const own = useQuery({ ...profileQuery(me?.id ?? ""), enabled: Boolean(me?.id) }).data;
  const viewer = useQuery(viewerQuery).data;
  // Her answer to this week's question, as the weekly read model lets this reader see it; none, no line.
  const thisWeek = useQuery(profileWeeklyQuery(card.slug)).data?.find((a) => a.week === mondayOf());
  // Articles and socials shows when the server says this reader may see that tab (its visibility, lexiconProfile);
  // memberArticles holds to the same rule.
  // My market and the Guestbook show only when the server says this reader may see them (null otherwise). Once a read
  // has failed the tab stays, so its own error line and Retry show (keyed on errorUpdatedAt: a retry's pending state
  // must not take the tab away again).
  const shown = (read: { data?: unknown; errorUpdatedAt: number }) => (read.data !== undefined ? read.data !== null : read.errorUpdatedAt > 0);
  const market = shown(useQuery(marketTabQuery(card.slug)));
  const guestbook = shown(useQuery(guestbookQuery(card.slug)));
  // Her portfolio is a tab only while there are photos this reader may see (the server's answer, null otherwise).
  const portfolio = useQuery(memberPortfolioQuery(card.slug)).data;
  const badges = useQuery(memberBadgesQuery).data;
  // "You both" in one sentence (SYE-94): cached in the profile, or asked for when the profile says so; the facts' line meanwhile.
  const asked = useQuery({ ...youBothSummaryQuery(card.slug, profile.youBoth ?? []), enabled: profile.youBothAsk === true }).data;
  const bothSummary = profile.youBothSummary ?? (profile.youBothAsk ? asked?.summary : undefined);
  const firstName = card.name.trim().split(/\s+/)[0] || card.name;

  return (
    <AppPage trail={false}>
      <AirShell page="/members" admin={viewer?.admin === true} name={own?.profile.full_name || me?.name || me?.email || ""} avatar={own?.avatarUrl} catalogueNumber={own?.profile.status === "approved" ? own.profile.catalogue_number : null}>
      <main id="main" tabIndex={-1} className="outline-none">
        <Breadcrumb className="px-(--twc-gut) py-2" trail={[<Link key="directory" to="/directory">Directory</Link>]} here={card.name} />

        <div className="px-(--twc-gut) pb-16 pt-6">
          <div className="mx-auto max-w-[1100px]">
            <LexiconProfile
              profile={profile}
              month={month}
              loadMeToo={(prompt) => meTooFn({ data: { slug: card.slug, prompt } })}
              thisWeek={thisWeek}
              badges={badgesOf(badges, card.key)}
              bothSummary={bothSummary}
              extraTabs={card.basic && !profile.own ? [] : [
                ...(portfolio ? [{ id: "portfolio", label: "Portfolio", body: <PortfolioGallery photos={portfolio.photos} label={`${firstName}’s portfolio`} /> }] : []),
                ...(profile.articles ? [{ id: "articles", label: "Articles and socials", body: <><ProfileSocials profile={profile} name={firstName} /><ArticlesTab slug={card.slug} name={firstName} own={profile.own} /></> }] : []),
                ...(market ? [{ id: "market", label: "My market", body: <MarketTab slug={card.slug} heading="h3" /> }] : []),
                ...(guestbook ? [{ id: "guestbook", label: "Guestbook", body: <GuestbookTab slug={card.slug} name={firstName} /> }] : []),
              ]}
              // The spec's cover buttons in its order (§3): Say hi · Book a coffee · Introduce me · Share.
              actions={(
                <>
                  {!profile.own && <BookCoffeeButton member={{ name: card.name, catalogueNumber: card.catalogueNumber }} />}
                  {!profile.own && <IntroduceButton member={{ name: card.name, catalogueNumber: card.catalogueNumber }} />}
                  <ProfileShare name={card.name} catalogueNumber={card.catalogueNumber} slug={card.slug} />
                </>
              )}
              bothAction={profile.own ? undefined : <BookCoffeeButton member={{ name: card.name, catalogueNumber: card.catalogueNumber }} />}
            />
            {/* The lead form (§8 Business extras) on another member's page when her tier carries it, and nothing on anyone
                else's: mounted, it also counts this view for her profile stats. The server still decides who may send. */}
            {!profile.own && tierHas(card.tier, "leadForm") && <div className="mt-8 max-w-[680px]"><LeadForm slug={card.slug} heading="h2" /></div>}
          </div>
        </div>

        {neighbors.length > 0 && (
          <section className="twc-sec" aria-labelledby="neighbors">
            <div className="twc-shead">
              <h2 id="neighbors" className="twc-h2 min-w-0">More neighbors from {card.neighborhood}</h2>
              <Link to="/directory" className="twc-link inline-flex min-h-11 items-center gap-1.5 font-plex text-xs uppercase leading-5 tracking-[0.08em]">
                See the directory <span aria-hidden>→</span>
              </Link>
            </div>
            <CardDeck label={`More neighbors from ${card.neighborhood}`}>
              {neighbors.map((m) => <LexiconCard key={m.key} card={m} badges={badgesOf(badges, m.key)} />)}
            </CardDeck>
          </section>
        )}
      </main>
      </AirShell>
    </AppPage>
  );
}
