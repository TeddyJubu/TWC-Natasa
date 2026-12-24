// The members' newsfeed (DESIGN.md "Newsfeed"), the canvas's feed(): its page head, the composer and the posts, newest
// first, with the side column in the canvas's order (her constellation, what's coming up, her channels in the rooms, and
// for a Member what Business adds), then what only the site has: neighbors to meet, her pass, the house rule and Write
// an article. Two tabs say whose posts: her constellation's or, inside it, only those of the members she follows
// (`src/features/follows/`). /feed?post=<id>, a post's shared link, opens with that post first. Approved members and admins only.
import * as React from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { cn, type MemberProfile } from "@/index";
import { AppPage } from "@/app/layout/AppLayout";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { ring } from "@/app/layout/app-classes";
import { Refusal } from "@/app/refusal";
import { AirShell } from "@/features/account/AirShell";
import { DeclinedSlot } from "@/features/account/shared";
import { eventsQuery, rsvpsQuery } from "@/features/events/queries";
import { eventWhen } from "@/features/events/format";
import { OutsideRsvpLink } from "@/features/cal/ui";
import { introsQuery, profileQuery, viewerQuery, type ProfileData } from "@/features/members/queries";
import { MemberDialog } from "@/features/members/MemberDialog";
import { CONSTELLATIONS, conName, type ConId } from "@/features/directory/constellations";
import { conOf } from "@/features/directory/people";
import { Composer } from "@/features/feed/Composer";
import { FeedPost } from "@/features/feed/FeedPost";
import { ProfileLinks } from "@/features/feed/profile-links";
import { feedPostQuery, feedQuery, type FeedPage as Feed, type FeedPost as Post } from "@/features/feed/queries";
import { OPEN_CHANNELS } from "@/features/rooms/channels";
import { WeeklyFeedItem } from "@/features/weekly/WeeklyQuestion";
import { followsQuery } from "@/features/follows/queries";
import { areaOfPlace } from "@/features/applications/schema";
import type { FeedFilter, FeedScope } from "@/features/feed/kinds";
import { LockedWording } from "@/features/membership/LockedWording";
import { Avatar, ButtonLink, Chip, Empty, FilterPills, Icon, LoadError, Loading, Notice, OpenRow, QueryGate, Section, ShowMore, Skeleton, Tab, TabList, TabPanel, Tabs, TextLink } from "@/ui";

/** `post`: the post a shared link opens the feed with. */
type Search = { post?: string };

export const Route = createFileRoute("/_authenticated/feed")({
  validateSearch: (raw: Record<string, unknown>): Search => ({ post: typeof raw.post === "string" && /^[\w-]{1,64}$/.test(raw.post) ? raw.post : undefined }),
  head: () => ({
    meta: [
      { title: "The feed — The Women’s Collective" },
      { name: "description", content: "News, asks, offers and events from members across Brooklyn, Queens and Manhattan." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: FeedPage,
});

const no4 = (n: number) => String(n).padStart(4, "0");
/** Gatherings in the side column, the canvas's three. */
const COMING_UP = 3;
/** Channels in the side column, the canvas's six. */
const CHANNELS_SHOWN = 6;
/** The weekly question comes after this many posts, so the newest words lead the page. */
const BEFORE_WEEKLY = 3;

/** "North Brooklyn · Founding 50": her constellation as the member pages name it, else her area, else nothing. */
function constellationLine(hood: string | null): string | undefined {
  const id = hood ? conOf(hood) : undefined;
  const con = CONSTELLATIONS.find((c) => c.id === id);
  if (!con) return areaOfPlace(hood)?.name;
  const status = con.live ? (con.status.startsWith("Live · ") ? con.status.slice("Live · ".length) : "Live") : con.status;
  return `${con.name} · ${status}`;
}

function FeedPage() {
  const { user } = Route.useRouteContext();
  const { post: sharedId } = Route.useSearch();
  const own = useQuery(profileQuery(user.id)).data;
  const viewer = useQuery(viewerQuery);
  const member = viewer.data?.member === true || viewer.data?.admin === true;
  // The chat rooms come with the directory (Tiers §2): not on the guest tier.
  const rooms = member && !viewer.data?.locked?.directory;
  const name = own?.profile.full_name || user.name || user.email;
  const hood = own?.profile.neighborhood ?? null;
  const home = constellationLine(hood);
  const [filter, setFilter] = React.useState<FeedFilter>("all");
  const [view, setView] = React.useState<FeedScope>("all");
  const [openMember, setOpenMember] = React.useState<MemberProfile | null>(null);
  // Following (owner's decision, 2026-12-21) is a view inside her own constellation, for a member whose plan reads the directory: the
  // members she can follow are the ones she can open. Anyone else (an admin with no membership, a Guest) has only the one view.
  const canFollow = viewer.data?.member === true && !viewer.data.locked?.directory && !!viewer.data.constellation;
  const scope: FeedScope = canFollow ? view : "all";
  const follows = useQuery({ ...followsQuery, ...(canFollow ? {} : { enabled: false }) });
  const feed = useInfiniteQuery({ ...feedQuery(filter, scope), enabled: member });
  const pages = feed.data?.pages ?? [];
  const posts = pages.flatMap((p) => p.posts);
  const head = pages[0];
  const shared = useQuery({ ...feedPostQuery(sharedId ?? ""), enabled: member && !!sharedId });
  // A post removed while she wrote takes its own alert with it, so the page says it, and takes the focus the post held.
  const [gone, setGone] = React.useState<"like" | "comment" | null>(null);
  const goneNote = React.useRef<HTMLDivElement>(null);
  const land = useFocusLanding();
  const draw = (p: Post) => (
    <FeedPost key={p.id} post={p} canReply={!viewer.data?.locked?.feedPosts}
      onGone={p.id === sharedId ? undefined : (lost) => { setGone(lost); land(() => goneNote.current); }} />
  );
  // The shared post stands above the list, so the list leaves it out, once it is there.
  const listed = shared.data && sharedId ? posts.filter((p) => p.id !== sharedId) : posts;
  // One keyed list, the question in it: a post pushed past it stays the same post, with the reply she is writing.
  const items = listed.map(draw);
  if (scope === "all" && filter === "all") items.splice(BEFORE_WEEKLY, 0, <WeeklyFeedItem key="weekly" />);
  // A shared link lands on its post: scrolled into view and focused (its article takes the focus), once it has come.
  const opened = shared.data && sharedId ? shared.data.id : undefined;
  React.useEffect(() => {
    if (!opened) return;
    // A frame later, after the page change has put focus on the heading (useRouteFocus): a post already read is here at once.
    const frame = requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(".air-feed-shared article");
      el?.scrollIntoView?.({ block: "start" });
      el?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [opened]);
  // "Just the feed" goes with the post above the list: the focus it held moves to the page, not nowhere.
  const had = React.useRef(sharedId);
  React.useEffect(() => {
    if (had.current && !sharedId && document.activeElement === document.body) document.getElementById("main")?.focus({ preventScroll: true });
    had.current = sharedId;
  }, [sharedId]);

  // A post stays in its writer's constellation (src/server/reach.ts); an admin reads every one.
  const lede = `News, questions and offers from ${viewer.data?.admin ? "every" : "your"} constellation.`;

  const filters: [FeedFilter, string][] = [["all", "All posts"], ...(hood ? [["hood", hood] as [FeedFilter, string]] : []), ["asks", "Asks & offers"], ["gatherings", "Events"]];

  /** Following nobody (or nobody she can still follow) says how to start; following some with nothing new says so. */
  const nobody = scope === "following" && follows.data?.length === 0;
  const list = (
    <>
      <FilterPills label="Filter the feed" look="words" className="air-feed-filters" value={filter} onChange={setFilter} options={filters.map(([value, label]) => ({ value, label }))} />
      {/* Post-shaped skeletons where the posts go, so nothing jumps when they land. An older page that fails says
          so under the list (below), not as the whole read failing. */}
      <QueryGate query={{ data: feed.data, isError: feed.isError && !feed.isFetchNextPageError, refetch: () => feed.refetch() }} what="posts" rows={3} shape="post">
        {listed.length === 0 && (nobody ? (
          <Empty title="Follow members to see their posts here" action={<TextLink to="/directory">Find members in the directory</TextLink>}>
            Follow a member from her profile or her card, and what she posts in your constellation shows up here. Only you can see who you follow.
          </Empty>
        ) : (
          <Empty icon="newspaper" title={scope === "following" ? "No posts from the members you follow yet" : posts.length ? "No other posts here yet" : filter === "all" ? "Nothing posted yet" : "No posts here yet"}>
            {scope === "following" ? (filter === "all" ? "Their new posts will show up here." : "Try another filter.")
              : !viewer.data?.locked?.feedPosts && (filter === "all" ? `${posts.length ? "Add one" : "Be the first"}: share a win, an ask or an offer.` : "Try another filter, or post the first one.")}
          </Empty>
        ))}
        {gone && (
          <Notice ref={goneNote} tabIndex={-1} role="alert" tone="danger" className="mb-4 text-sm outline-none">
            <p>That post has been removed{gone === "comment" ? ", so your comment wasn’t sent" : ""}.</p>
          </Notice>
        )}
        <div className="air-feed-list">
          {items}
        </div>
      </QueryGate>
      {feed.isFetchNextPageError && <LoadError className="mt-4" message="We couldn’t load older posts." error={feed.error} onRetry={() => feed.fetchNextPage()} />}
      {feed.hasNextPage ? (
        <ShowMore size="compact" className="mt-6" busy={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}><Icon name="arrow-down" />Older posts</ShowMore>
      ) : listed.length > 0 && <p className="air-feed-end">You’re all caught up</p>}
    </>
  );

  return (
    <AppPage trail={false}>
      <AirShell
        page="/feed" waiting={viewer.isPending || (member && (feed.isPending || (!!sharedId && shared.isPending)))} admin={viewer.data?.admin === true} declined={own?.profile.status === "declined"} name={name} avatar={own?.avatarUrl}
        catalogueNumber={own?.profile.status === "approved" ? own.profile.catalogue_number : null}
      >
        <main id="main" tabIndex={-1} className="outline-none">
          <section className="twc-phd">
            <div>
              <span className="twc-eyebrow">{home ?? "Members"}</span>
              <h1>The <i>feed</i></h1>
              <p className="twc-lede">{lede}</p>
            </div>
          </section>

          <section className="air-sec">
          <div className="air-two">
          <div className="min-w-0">
            {viewer.isError && !viewer.data ? (
              <LoadError message="We couldn’t load the feed right now." error={viewer.error} onRetry={() => viewer.refetch()} />
            ) : viewer.isPending ? (
              <Loading className="air-feed-status">Loading the feed…</Loading>
            ) : !member ? (
              viewer.data.declined ? <DeclinedSlot /> : (
                <Empty icon="shield-check" title="Unlocks once you’re welcomed in"
                  action={own && !own.hasApplication && <TextLink to="/join">Haven’t applied yet? Start your application</TextLink>}>
                  Members share news, asks, offers and events here.
                </Empty>
              )
            ) : (
              <ProfileLinks.Provider value={!viewer.data.locked?.directory}>
                {sharedId && <SharedPost query={shared}>{draw}</SharedPost>}
                {viewer.data.locked?.feedPosts ? <Notice className="text-sm"><p><LockedWording text={viewer.data.locked.feedPosts} /></p></Notice> : <Compose to={head?.to} hood={hood} />}
                {canFollow ? (
                  <Tabs value={scope} onChange={setView} className="contents">
                    <TabList label="Which posts" className="air-feed-scope">
                      <Tab value="all">{viewer.data.admin ? "Every constellation" : "Your constellation"}</Tab>
                      <Tab value="following">Following</Tab>
                    </TabList>
                    <TabPanel value="all">{scope === "all" && list}</TabPanel>
                    <TabPanel value="following">{scope === "following" && list}</TabPanel>
                  </Tabs>
                ) : list}
              </ProfileLinks.Provider>
            )}
          </div>

          {member && (
            <aside aria-label="Your constellation and what’s coming up" className="air-side air-feed-side">
              <Section side title="Your constellation">
                <p className="text-app-muted">{home ?? "Choose your neighborhood on your profile."}</p>
                <p className="air-feed-go">
                  {rooms && <TextLink look="tool" to="/rooms">Who’s online →</TextLink>}
                  <TextLink look="tool" to="/directory">Who’s in the directory →</TextLink>
                </p>
              </Section>
              <ComingUp userId={user.id} />
              {rooms && <Channels />}
              {rooms && !viewer.data?.admin && own?.profile.tier === "member" && <Upgrade />}
              <Neighbors userId={user.id} hood={hood} onOpen={setOpenMember} />
              <FeedPass own={own} name={name} mine={head?.mine} constellation={viewer.data?.constellation} />
              <div className="air-feed-why">
                <p>Keep it neighborly: wins, asks, offers and events. Cold sales pitches get returned to sender.</p>
                {head && <p>{head.week ? `${head.week} new this week` : "Quiet this week"}</p>}
                <p className="air-feed-go"><TextLink look="tool" to="/my-articles">Write an article →</TextLink></p>
              </div>
            </aside>
          )}
          </div>
          </section>
          <MemberDialog member={openMember} onClose={() => setOpenMember(null)} />
        </main>
      </AirShell>
    </AppPage>
  );
}

/** The composer, once the feed has said whom her posts reach; a member with no constellation is shown the way to one instead, above any draft she had started. */
function Compose({ to, hood }: { to: Feed["to"] | undefined; hood: string | null }) {
  return (
    <Composer to={to} nowhere={<Notice className="text-sm">
      {hood ? <p>Posts stay in the writer’s constellation, and {hood} isn’t in one of the five yet.</p>
        : <p>Posts stay in the writer’s constellation. <TextLink to="/account" hash="where">Choose your neighborhood</TextLink> to read and write yours.</p>}
    </Notice>} />
  );
}

/** The post a shared link names, first on the page. One that is gone, or that she may not see, says so and leaves the feed below. */
function SharedPost({ query, children }: { query: { data?: Post; isError: boolean; error: unknown; refetch: () => unknown }; children: (post: Post) => React.ReactNode }) {
  const gone = query.error instanceof Refusal && query.error.status === 404;
  return (
    <section aria-label="The post you opened" className="air-feed-shared">
      <p className="air-feed-shared-h"><span className="twc-eyebrow">The post you opened</span><TextLink look="tool" to="/feed">Just the feed →</TextLink></p>
      {gone ? <Empty icon="newspaper" title="We couldn’t find that post">It may have been taken down, or it belongs to another constellation.</Empty>
        : query.data ? children(query.data)
          : query.isError ? <LoadError message="We couldn’t load that post right now." error={query.error} onRetry={() => query.refetch()} />
            : <Skeleton shape="post" count={1} label="Loading the post…" />}
    </section>
  );
}

/** The first of her constellation's open channels; the rest, the private ones among them, are on /rooms. */
function Channels() {
  return (
    <Section side title="Your channels">
      <ul className="air-feed-chans">
        {OPEN_CHANNELS.slice(0, CHANNELS_SHOWN).map((c) => <li key={c.id}><Link to="/rooms" search={{ channel: c.id }} className={ring}>{c.name}</Link></li>)}
      </ul>
    </Section>
  );
}

/** What Business adds for a Member, in the words of what the site does for it today. */
function Upgrade() {
  return (
    <section aria-labelledby="feed-upgrade" className="air-feed-up twc-c-cobalt">
      <h2 id="feed-upgrade">Reach every <i>constellation</i></h2>
      <p>Business members search the whole directory, use the chat rooms of all five constellations, come first in search and post their own offers.</p>
      <ButtonLink to="/membership" variant="on-cobalt" size="small">Upgrade to Business</ButtonLink>
    </section>
  );
}

/** Her pass in the colour she picked on /account, with her tally on the feed. Only facts that are set. */
function FeedPass({ own, name, mine, constellation }: { own: ProfileData | null | undefined; name: string; mine?: { posts: number; loves: number }; constellation?: ConId }) {
  const p = own?.profile;
  const n = p?.status === "approved" ? p.catalogue_number : null;
  const con = p?.neighborhood ? conOf(p.neighborhood) : constellation;
  const caption = [p?.specialty || p?.role_title, con && conName(con)].filter(Boolean).join(" · ");
  return (
    <section aria-label="Your member pass" className={cn("air-feed-pass", `pass--${p?.card_color ?? "mustard"}`)}>
      <p className="air-feed-pass-top"><b>Member card</b>{n != null && <span>No. {no4(n)}</span>}</p>
      <div className="air-feed-pass-who">
        <Avatar name={name} src={own?.avatarUrl} size="2xl" />
        <div className="min-w-0"><p className="air-feed-pass-name">{name}</p>{caption && <p className="air-feed-pass-cap">{caption}</p>}</div>
      </div>
      <div aria-hidden className="air-feed-pass-perf" />
      {mine && (
        <dl className="air-feed-pass-tally">
          <div><dt>Posts</dt><dd>{mine.posts}</dd></div>
          <div><dt>Loves</dt><dd>{mine.loves}</dd></div>
        </dl>
      )}
    </section>
  );
}

/** Up to four members to meet, her neighborhood first (the same introductions /account shows); each opens her card. */
function Neighbors({ userId, hood, onOpen }: { userId: string; hood: string | null; onOpen: (m: MemberProfile) => void }) {
  const intros = useQuery(introsQuery(userId, hood));
  const list = intros.data ?? [];
  if (list.length === 0) return null;
  return (
    <Section side title="Neighbors to meet">
      <ul>
        {list.map((m) => (
          <li key={m.id}>
            <OpenRow media={<Avatar name={m.name} src={m.image} size="sm" />} title={m.name} note={[m.role, m.area].filter(Boolean).join(" · ")}
              aria-haspopup="dialog" onClick={() => onOpen(m)} />
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** The next few gatherings, with the ones she's going to marked. */
function ComingUp({ userId }: { userId: string }) {
  const events = useQuery(eventsQuery);
  const rsvps = new Set(useQuery(rsvpsQuery(userId)).data ?? []);
  const next = (events.data ?? []).slice(0, COMING_UP);
  const thisMonth = eventWhen(new Date().toISOString()).month;
  if (next.length === 0) return null;
  return (
    <Section side title="Coming up">
      <ul className="air-evlist">
        {next.map((e) => {
          const when = eventWhen(e.starts_at);
          const going = rsvps.has(e.id);
          return (
            <li key={e.id}>
              <b aria-hidden>{when.day}</b>
              <div className="min-w-0">
                <p className="air-evlist-n">{e.title}</p>
                {/* The big day stands for the date while it is this month's; a later month is said. */}
                <p className="air-evlist-m">
                  {when.weekday}<span className={when.month === thisMonth ? "sr-only" : undefined}>, {when.month} {when.day}</span> {when.time.toLowerCase()}{e.location && ` · ${e.location}`}
                </p>
                {going && <Chip tone="ok" className="mt-1.5">You’re going</Chip>}
                {e.rsvp && !e.ticketed && <p className="mt-1.5"><OutsideRsvpLink rsvp={e.rsvp} title={e.title} className={cn("air-link", ring)} /></p>}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="air-feed-go"><TextLink look="tool" to="/calendar">The calendar →</TextLink></p>
    </Section>
  );
}
