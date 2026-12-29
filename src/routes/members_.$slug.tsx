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
import { conName } from "@/features/directory/constellations";
import { lexiconProfileFn, meTooFn } from "@/features/lexicon/fns";
import { AirShell } from "@/features/account/AirShell";
import { sessionFn } from "@/features/auth/fns";
import { profileQuery, viewerQuery } from "@/features/members/queries";
import { ArticlesTab } from "@/features/articles/ArticlesTab";
import { hides } from "@/features/directory/profile-pages";
import { memberArticlesQuery } from "@/features/articles/queries";
import { GuestbookTab } from "@/features/guestbook/GuestbookTab";
import { guestbookQuery } from "@/features/guestbook/queries";
import { MarketTab } from "@/features/market/MarketTab";
import { marketTabQuery } from "@/features/market/queries";
import { IntroduceButton } from "@/features/introductions/IntroduceButton";
import { youBothSummaryQuery } from "@/features/lexicon-ai/queries";
import { BookCoffeeButton } from "@/features/coffee/BookCoffeeButton";
import { FollowButton } from "@/features/follows/FollowButton";
import { LockedWording } from "@/features/membership/LockedWording";
import { LeadForm } from "@/features/leads/LeadForm";
import { tierHas } from "@/features/membership/plans";
import { profileWeeklyQuery } from "@/features/weekly/queries";
import { mondayOf } from "@/features/weekly/weekly";
import { Breadcrumb, ButtonLink } from "@/ui";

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
    const description = [card.role && card.business ? `${card.role} at ${card.business}` : card.role || card.business, card.constellation && conName(card.constellation)]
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
  const locked = viewer?.locked;
  // Her answer to this week's question, as the weekly read model lets this reader see it; none, no line.
  const thisWeek = useQuery(profileWeeklyQuery(card.slug)).data?.find((a) => a.week === mondayOf());
  // A Guest's page is who she is, to everyone but herself (§8). Her own page leaves out what she hides, so she sees what
  // others do. My market, the Guestbook and her articles are drawn only when the server says this reader may see them
  // (null otherwise) and, the first and the last, there are some. Once a read has failed its section stays, so its own
  // error line and Retry show (keyed on errorUpdatedAt: a retry's pending state must not take it away again).
  const open = !card.basic || profile.own;
  const shown = (read: { data?: unknown; errorUpdatedAt: number }) => (read.data !== undefined ? read.data !== null : read.errorUpdatedAt > 0);
  const marketRead = useQuery({ ...marketTabQuery(card.slug), ...(open ? {} : { enabled: false }) });
  const market = open && !hides(profile, "market") && shown(marketRead) && marketRead.data?.items.length !== 0;
  const guestbookRead = useQuery({ ...guestbookQuery(card.slug), ...(open ? {} : { enabled: false }) });
  const guestbook = open && !hides(profile, "guestbook") && shown(guestbookRead);
  const writes = open && profile.articles === true && !hides(profile, "articles");
  const articlesRead = useQuery({ ...memberArticlesQuery(card.slug), ...(writes ? {} : { enabled: false }) });
  const articles = writes && shown(articlesRead) && articlesRead.data?.length !== 0;
  const badges = useQuery(memberBadgesQuery).data;
  // "You both" in one sentence (SYE-94): cached in the profile, or asked for when the profile says so; the facts' line meanwhile.
  const asked = useQuery({ ...youBothSummaryQuery(card.slug, profile.youBoth ?? []), enabled: profile.youBothAsk === true }).data;
  const bothSummary = profile.youBothSummary ?? (profile.youBothAsk ? asked?.summary : undefined);
  const member = { name: card.name, catalogueNumber: card.catalogueNumber };
  const moreFrom = card.constellation ? `More neighbors from ${conName(card.constellation)}` : "More neighbors";
  const firstName = card.name.trim().split(/\s+/)[0] || card.name;

  return (
    <AppPage trail={false}>
      <AirShell page="/members" admin={viewer?.admin === true} name={own?.profile.full_name || me?.name || me?.email || ""} avatar={own?.avatarUrl} catalogueNumber={own?.profile.status === "approved" ? own.profile.catalogue_number : null}>
      <main id="main" tabIndex={-1} className="outline-none">
        {!profile.own && <Breadcrumb className="px-(--twc-gut) py-2" trail={[<Link key="directory" to="/directory">Directory</Link>]} here={card.name} />}

        <LexiconProfile
          profile={profile}
          month={month}
          loadMeToo={(prompt) => meTooFn({ data: { slug: card.slug, prompt } })}
          thisWeek={thisWeek}
          badges={badgesOf(badges, card.key)}
          bothSummary={bothSummary}
          actions={(
            <>
              {!profile.own && <FollowButton member={{ ...member, constellation: card.constellation }} />}
              {/* What she posted and passed on: posts stay in their writer's constellation, so only for one who shares it. */}
              {viewer?.constellation && viewer.constellation === card.constellation && <ButtonLink variant="outline" size="compact" to="/feed" search={{ by: card.catalogueNumber }}>Posts</ButtonLink>}
              {!profile.own && !locked?.bookCoffee && <BookCoffeeButton member={member} />}
              {/* Messages are on and hers to use (the viewer read says so); the page begins the conversation by this number. */}
              {!profile.own && viewer?.messages && <ButtonLink variant="outline" size="compact" to="/messages" search={{ to: card.catalogueNumber }}>Send a message</ButtonLink>}
              {/* Share comes with Member (plans.ts); the locks are the reader's own tier, an admin's never. */}
              {!locked?.share && <ProfileShare name={card.name} catalogueNumber={card.catalogueNumber} slug={card.slug} />}
            </>
          )}
          bothAction={profile.own ? undefined : locked?.bookCoffee ? <p><LockedWording text={locked.bookCoffee} /></p> : <BookCoffeeButton member={member} />}
          knowSomeone={profile.own || locked?.introductions ? undefined : <IntroduceButton member={member} label="I know someone" />}
          sections={(
            <>
              {articles && <section className="book-after" aria-labelledby="articles-h"><h2 id="articles-h">Articles</h2><ArticlesTab slug={card.slug} name={firstName} own={profile.own} /></section>}
              {market && <div className="book-after"><MarketTab slug={card.slug} heading="h2" /></div>}
            </>
          )}
          guestbook={guestbook && <GuestbookTab slug={card.slug} name={firstName} />}
          canSign={guestbook && guestbookRead.data?.canWrite === true}
        />

        {/* The lead form (§8 Business extras) on another member's page when her tier carries it, and nothing on anyone
            else's: mounted, it also counts this view for her profile stats. The server still decides who may send. */}
        {!profile.own && tierHas(card.tier, "leadForm") && <div className="book-lead"><LeadForm slug={card.slug} heading="h2" /></div>}

        {neighbors.length > 0 && (
          <section className="twc-sec" aria-labelledby="neighbors">
            <div className="twc-shead">
              <h2 id="neighbors" className="twc-h2 min-w-0">{moreFrom}</h2>
              <Link to="/directory" className="twc-link inline-flex min-h-11 items-center gap-1.5 font-plex text-xs uppercase leading-5 tracking-[0.08em]">
                See the directory <span aria-hidden>→</span>
              </Link>
            </div>
            <CardDeck label={moreFrom}>
              {neighbors.map((m) => <LexiconCard key={m.key} card={m} badges={badgesOf(badges, m.key)} />)}
            </CardDeck>
          </section>
        )}
      </main>
      </AirShell>
    </AppPage>
  );
}
