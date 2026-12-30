// The members' newsfeed (DESIGN.md "Newsfeed"), a butter head, then three columns: her side on the left (her pass, her
// channels in the rooms, her constellation's links and the house rule), the composer and the posts, newest first, and the
// club's side on the right (what's coming up, what members talk about, neighbors to meet and, for a Member, what Business
// adds). Tabs say whose posts: her constellation's; inside it, only those of the members she follows
// (`src/features/follows/`); or the ones she saved. /feed?post=<id>, a post's shared link, opens with that post first;
// ?q= is a search (words, or one #tag) and ?by= one member's posts, by her number. Approved members and admins only.
import * as React from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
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
import { FeedDesk } from "@/features/feed/desk";
import { useDesk } from "@/features/feed/desk-context";
import { firstName } from "@/features/feed/format";
import { freshen, useFollow, useMute } from "@/features/feed/mutations";
import { feedNewsQuery, feedPostQuery, feedQuery, type FeedMember, type FeedPage as Feed, type FeedPost as Post } from "@/features/feed/queries";
import { OPEN_CHANNELS } from "@/features/rooms/channels";
import { WeeklyFeedItem } from "@/features/weekly/WeeklyQuestion";
import { followsQuery } from "@/features/follows/queries";
import { areaOfPlace } from "@/features/applications/schema";
import { MAX_QUERY, type FeedFilter, type FeedScope } from "@/features/feed/kinds";
import { errorMessage } from "@/features/account/helpers";
import { LockedWording } from "@/features/membership/LockedWording";
import { Avatar, Button, ButtonLink, Changing, Chip, Empty, FilterPills, Icon, LoadError, Loading, Notice, OpenRow, QueryGate, SearchField, Section, ShowMore, Skeleton, Tab, TabList, TabPanel, Tabs, TextButton, TextLink } from "@/ui";

/** `post`: the post a shared link opens the feed with; `q`: what she searches for; `by`: one member's posts, by her number. */
type Search = { post?: string; q?: string; by?: number };
/** An address may spell a search of digits as a number, and a member's number as words. */
const searchOf = (raw: unknown) => (typeof raw === "string" || typeof raw === "number" ? String(raw).trim().slice(0, MAX_QUERY) || undefined : undefined);
const numberOf = (raw: unknown) => { const n = typeof raw === "string" && /^\d{1,7}$/.test(raw) ? Number(raw) : raw; return typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : undefined; };

export const Route = createFileRoute("/_authenticated/feed")({
  validateSearch: (raw: Record<string, unknown>): Search => ({ post: typeof raw.post === "string" && /^[\w-]{1,64}$/.test(raw.post) ? raw.post : undefined, q: searchOf(raw.q), by: numberOf(raw.by) }),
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
/** Gatherings in the side column. */
const COMING_UP = 3;
/** Channels in the side column. */
const CHANNELS_SHOWN = 6;
/** Pages that load by themselves as she nears the end; after them she asks for more, so the foot of the page can be reached. */
const OPEN_PAGES = 3;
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
  const { post: sharedId, q, by } = Route.useSearch();
  const qc = useQueryClient();
  const own = useQuery(profileQuery(user.id)).data;
  const viewer = useQuery(viewerQuery);
  const member = viewer.data?.member === true || viewer.data?.admin === true;
  // Not on the guest tier (Tiers §2).
  const rooms = member && !viewer.data?.locked?.chatRooms;
  const name = own?.profile.full_name || user.name || user.email;
  const hood = own?.profile.neighborhood ?? null;
  const home = constellationLine(hood);
  const [filter, setFilter] = React.useState<FeedFilter>("all");
  const [view, setView] = React.useState<FeedScope>("all");
  const [openMember, setOpenMember] = React.useState<MemberProfile | null>(null);
  // Following (owner's decision, 2026-12-21) is a view inside her own constellation, for a member whose plan has it: the
  // members she can follow are the ones she can open. Anyone else (an admin with no membership, a Guest) has only the one view.
  const canFollow = viewer.data?.member === true && !viewer.data.locked?.follow && !!viewer.data.constellation;
  // A search or one member's posts stands in place of the tabs; her tab is there when she comes back.
  const narrowed = !!q || by !== undefined;
  const scope: FeedScope = narrowed || (view === "following" && !canFollow) ? "all" : view;
  const follows = useQuery({ ...followsQuery, ...(canFollow ? {} : { enabled: false }) });
  const feed = useInfiniteQuery({ ...feedQuery(filter, scope, { q, by }), enabled: member });
  const pages = feed.data?.pages ?? [];
  const posts = pages.flatMap((p) => p.posts);
  const head = pages[0];
  const shared = useQuery({ ...feedPostQuery(sharedId ?? ""), enabled: member && !!sharedId });
  const canPost = !viewer.data?.locked?.feedPosts;
  // A post removed while she wrote takes its own alert with it, so the page says it, and takes the focus the post held.
  const [gone, setGone] = React.useState<"like" | "comment" | null>(null);
  const goneNote = React.useRef<HTMLDivElement>(null);
  const land = useFocusLanding();
  const draw = (p: Post) => (
    <FeedPost key={p.id} post={p} canReply={canPost}
      onGone={p.id === sharedId ? undefined : (lost) => { setGone(lost); land(() => goneNote.current); }} />
  );
  // The shared post stands above the list, so the list leaves it out, once it is there.
  const listed = shared.data && sharedId ? posts.filter((p) => p.id !== sharedId) : posts;
  // One keyed list, the question in it: a post pushed past it stays the same post, with the reply she is writing.
  const items = listed.map(draw);
  if (scope === "all" && filter === "all" && !narrowed) items.splice(BEFORE_WEEKLY, 0, <WeeklyFeedItem key="weekly" />);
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

  // Whom her posts reach is the same on every list: the last answer stands while another list loads.
  const reaches = React.useRef<Feed["to"] | undefined>(undefined);
  if (head) reaches.current = head.to;
  const who = { name, image: own?.avatarUrl };
  // A post goes where its writer chose (src/server/reach.ts); an admin reads every one.
  const lede = viewer.data?.admin ? "News, questions and offers from every constellation." : "News, questions and offers from your constellation, and what others share with all of TWC.";

  // A reported post waits for an admin: its filter is there while one does, and while she is on it.
  const reported = head?.reported ?? 0;
  const filters: [FeedFilter, string][] = [["all", "All posts"], ...(hood ? [["hood", hood] as [FeedFilter, string]] : []), ["asks", "Asks & offers"], ["gatherings", "Events"],
    ...(viewer.data?.admin && (reported > 0 || filter === "reported") ? [["reported", `Reported · ${reported}`] as [FeedFilter, string]] : [])];

  /** Following nobody (or nobody she can still follow) says how to start; following some with nothing new says so. */
  const nobody = scope === "following" && follows.data?.length === 0;
  const list = (
    <>
      {by === undefined && <FilterPills label="Filter the feed" look="chip" scrolls className="air-feed-filters" value={filter} onChange={setFilter} options={filters.map(([value, label]) => ({ value, label }))} />}
      {!narrowed && head && filter !== "reported" && scope !== "saved" && <NewPosts key={`${scope} ${filter}`} filter={filter} scope={scope} top={head.top ?? "0"} onShow={() => freshen(qc, feedQuery(filter, scope).queryKey)} />}
      {/* Post-shaped skeletons where the posts go, so nothing jumps when they land. An older page that fails says
          so under the list (below), not as the whole read failing. */}
      <QueryGate query={{ data: feed.data, isError: feed.isError && !feed.isFetchNextPageError, refetch: () => feed.refetch() }} what="posts" rows={3} shape="post">
        {listed.length === 0 && (nobody ? (
          <Empty title="Follow members to see their posts here" action={<TextLink to="/directory">Find members in the directory</TextLink>}>
            Follow a member from her profile or her card, and what she posts in your constellation shows up here. Only you can see who you follow.
          </Empty>
        ) : narrowed ? (
          <Empty icon={q ? "search" : "newspaper"} title={q ? `Nothing found for “${q}”` : "No posts yet"}>{q ? "Try fewer words, a member’s name or a #tag." : undefined}</Empty>
        ) : scope === "saved" ? (
          <Empty icon="bookmark" title={filter === "all" ? "Nothing saved yet" : "No saved posts here"}>{filter === "all" ? "Press Save on a post to find it here later. Only you can see what you save." : "Try another filter."}</Empty>
        ) : filter === "reported" ? (
          <Empty icon="shield-check" title="Nothing reported">When a member reports a post, it waits for you here.</Empty>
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
      {feed.hasNextPage && pages.length < OPEN_PAGES && !feed.isFetchNextPageError && <Nearing onNear={() => { if (!feed.isFetching) void feed.fetchNextPage(); }} />}
      {feed.hasNextPage ? (
        <ShowMore variant="primary" className="air-feed-more" busy={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}><Icon name="arrow-down" />Older posts</ShowMore>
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
          <section className="twc-phd air-feed-head">
            <h1>The feed<span aria-hidden>.</span></h1>
            <div>
              <p className="twc-lede">{lede}</p>
              <p className="twc-eyebrow">{home ?? "Members"}</p>
              {/* Its line is kept free until the feed has said, so nothing moves. */}
              <p className="air-feed-week">{head && (head.week ? `${head.week} new this week` : "Quiet this week")}</p>
            </div>
          </section>

          <FeedDesk to={head?.to} who={who}>
          <section className="air-feed-cols">
          <div className="air-feed-stream">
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
              <>
                {sharedId && <SharedPost query={shared}>{(p) => <FeedPost key={p.id} post={p} canReply={canPost} whole />}</SharedPost>}
                {/* Put away and not taken down while she searches: her draft is there when she comes back. */}
                <div hidden={narrowed}>
                  {viewer.data.locked?.feedPosts ? <Notice className="text-sm"><p><LockedWording text={viewer.data.locked.feedPosts} /></p></Notice> : <Compose to={head?.to ?? reaches.current} hood={hood} who={who} />}
                </div>
                {by !== undefined ? <MemberPosts by={by} member={head?.member} canFollow={canFollow} muted={head?.muted.some((m) => m.number === by) ?? false} />
                  : <FindPosts q={q} />}
                {!narrowed ? (
                  <Tabs value={scope} onChange={setView} className="contents">
                    <TabList label="Which posts" look="words" className="air-feed-scope">
                      <Tab value="all">{viewer.data.admin ? "Every constellation" : "Your constellation"}</Tab>
                      {canFollow && <Tab value="following">Following</Tab>}
                      <Tab value="saved">Saved</Tab>
                    </TabList>
                    <TabPanel value="all">{scope === "all" && list}</TabPanel>
                    {canFollow && <TabPanel value="following">{scope === "following" && list}</TabPanel>}
                    <TabPanel value="saved">{scope === "saved" && list}</TabPanel>
                  </Tabs>
                ) : list}
              </>
            )}
          </div>

          {member && (
            <aside aria-label="Your constellation and what’s coming up" className="air-feed-side">
              <div className="air-feed-rail">
                <FeedPass own={own} name={name} mine={head?.mine} />
                {rooms && <Channels />}
                <Section side title="Your constellation">
                  {!home && <p className="text-app-muted">Choose your neighborhood on your profile.</p>}
                  <p className="air-feed-go">
                    {rooms && <TextLink look="tool" to="/rooms">Who’s online</TextLink>}
                    <TextLink look="tool" to="/directory">Who’s in the directory</TextLink>
                    <TextLink look="tool" to="/my-articles">Write an article</TextLink>
                  </p>
                </Section>
                <p className="air-feed-why">Keep it neighborly: wins, asks, offers and events. Cold sales pitches get returned to sender.</p>
              </div>
              <div className="air-feed-rail">
                <ComingUp userId={user.id} />
                <TalkedAbout tags={head?.tags ?? []} />
                <Neighbors userId={user.id} hood={hood} onOpen={setOpenMember} />
                <Muted members={head?.muted ?? []} />
                {rooms && !viewer.data?.admin && own?.profile.tier === "member" && <Upgrade />}
              </div>
            </aside>
          )}
          </section>
          </FeedDesk>
          <MemberDialog member={openMember} onClose={() => setOpenMember(null)} />
        </main>
      </AirShell>
    </AppPage>
  );
}

/** The composer, once the feed has said whom her posts reach; a member with no constellation is shown the way to one instead, above any draft she had started. */
function Compose({ to, hood, who }: { to: Feed["to"] | undefined; hood: string | null; who: React.ComponentProps<typeof Composer>["who"] }) {
  return (
    <Composer to={to} who={who} nowhere={<Notice className="text-sm">
      {hood ? <p>Posts go to the writer’s constellation, and {hood} isn’t in one of the five yet.</p>
        : <p>Posts go to the writer’s constellation. <TextLink to="/account" hash="where">Choose your neighborhood</TextLink> to read and write yours.</p>}
    </Notice>} />
  );
}

/** The post a shared link names, first on the page. One that is gone, or that she may not see, says so and leaves the feed below. */
function SharedPost({ query, children }: { query: { data?: Post; isError: boolean; error: unknown; refetch: () => unknown }; children: (post: Post) => React.ReactNode }) {
  const gone = query.error instanceof Refusal && query.error.status === 404;
  return (
    <section aria-label="The post you opened" className="air-feed-shared">
      <p className="air-feed-shared-h"><span className="twc-eyebrow">The post you opened</span><TextLink look="tool" to="/feed">Just the feed →</TextLink></p>
      {gone ? <Empty icon="newspaper" title="We couldn’t find that post">It may have been taken down, or its writer shares it with another constellation.</Empty>
        : query.data ? children(query.data)
          : query.isError ? <LoadError message="We couldn’t load that post right now." error={query.error} onRetry={() => query.refetch()} />
            : <Skeleton shape="post" count={1} label="Loading the post…" />}
    </section>
  );
}

/** The search above the list: words, a member's name or a #tag. It looks as she types, and is an address she can come back to. */
function FindPosts({ q = "" }: { q?: string }) {
  const navigate = Route.useNavigate();
  const [text, setText] = React.useState(q);
  const heading = React.useRef<HTMLHeadingElement>(null);
  const sent = React.useRef(q);
  // Another search came from the page (a #tag she pressed, or Back): the box says it, and the focus goes to what was found.
  React.useEffect(() => {
    if (sent.current === q) return;
    sent.current = q;
    setText(q);
    if (q) requestAnimationFrame(() => { heading.current?.focus({ preventScroll: true }); heading.current?.scrollIntoView?.({ block: "center" }); });
  }, [q]);
  const go = React.useCallback((next: string) => {
    if (next === sent.current) return;
    const replace = !!sent.current && !!next; // one step back, however many letters
    sent.current = next;
    void navigate({ to: "/feed", search: next ? { q: next } : {}, replace, resetScroll: false });
  }, [navigate]);
  React.useEffect(() => {
    const t = setTimeout(() => go(text.trim()), text ? 350 : 0);
    return () => clearTimeout(t);
  }, [text, go]);
  return (
    <div className="air-feed-find" role="search">
      <SearchField soft compact value={text} onValue={setText} maxLength={MAX_QUERY} aria-label="Search the feed" placeholder="Search the feed" onKeyDown={(e) => { if (e.key === "Enter") go(text.trim()); }} />
      {q && <h2 ref={heading} tabIndex={-1}>{q.startsWith("#") ? `Posts with ${q}` : `Posts about “${q}”`}</h2>}
    </div>
  );
}

/** Whose posts these are, over them: her face and name, then Follow and Mute. */
function MemberPosts({ by, member, canFollow, muted }: { by: number; member?: Feed["member"]; canFollow: boolean; muted: boolean }) {
  const heading = React.useRef<HTMLHeadingElement>(null);
  const follows = useQuery({ ...followsQuery, ...(canFollow ? {} : { enabled: false }) }).data;
  const follow = useFollow(), mute = useMute(), desk = useDesk();
  const there = !!member;
  React.useEffect(() => { if (there) { heading.current?.focus({ preventScroll: true }); heading.current?.scrollIntoView?.({ block: "center" }); } }, [by, there]);
  const failed = (error: Error) => desk.say(errorMessage(error));
  const following = !!follows?.includes(by);
  return (
    <section aria-label="Whose posts these are" className="air-feed-by">
      {member && <Avatar name={member.name} src={member.image} size="xl" />}
      <div className="min-w-0 flex-1">
        <h2 ref={heading} tabIndex={-1}>{member ? (member.you ? "Your posts" : member.name) : "Posts"}</h2>
        {member && <p>{[member.line, member.area].filter(Boolean).join(" · ")}</p>}
        <p className="air-feed-go"><TextLink look="tool" to="/feed">← Back to the feed</TextLink></p>
      </div>
      {member && !member.you && (
        <div className="air-feed-by-act">
          {canFollow && Array.isArray(follows) && <Button size="compact" variant={following ? "outline" : "primary"} busy={follow.isPending} onClick={() => follow.mutate({ member: by, on: !following }, { onError: failed })}>{following ? "Following" : "Follow"}<span className="sr-only"> {member.name}</span></Button>}
          <Button size="compact" variant="outline" busy={mute.isPending} onClick={() => mute.mutate({ member: by, on: !muted }, { onError: failed })}>{muted ? "Unmute" : "Mute"}<span className="sr-only"> {member.name}</span></Button>
        </div>
      )}
    </section>
  );
}

/** "3 new posts", over the list once something has come since it was read. Pressing it shows them, from the top. */
function NewPosts({ filter, scope, top, onShow }: { filter: FeedFilter; scope: FeedScope; top: string; onShow: () => Promise<unknown> }) {
  const news = useQuery(feedNewsQuery(filter, scope, top)).data;
  const [busy, setBusy] = React.useState(false);
  const count = news?.count ?? 0;
  const said = <span><Changing value={count} roll>{count > 20 ? "20+" : count}</Changing> new {count === 1 ? "post" : "posts"}</span>;
  const show = async () => {
    setBusy(true);
    await onShow();
    const first = document.querySelector<HTMLElement>(".air-feed-list article");
    const quiet = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    first?.focus({ preventScroll: true });
    first?.scrollIntoView?.({ block: "start", behavior: quiet ? "auto" : "smooth" });
    setBusy(false);
  };
  return (
    <div className="air-feed-new" role="status">
      {count > 0 && <Button size="compact" busy={busy} busyLabel="Loading…" onClick={() => void show()}><Icon name="arrow-up" className="size-4" />{news.faces.length > 0 && <span className="air-feed-new-who">{news.faces.map((f) => <Avatar key={f.name} name={f.name} src={f.image} size="sm" />)}</span>}{said}</Button>}
    </div>
  );
}

/** Unseen, a little before the list's end: when it comes near the window the next page is asked for. */
function Nearing({ onNear }: { onNear: () => void }) {
  const mark = React.useRef<HTMLDivElement>(null);
  const near = React.useRef(onNear);
  near.current = onNear;
  React.useEffect(() => {
    if (!mark.current || typeof IntersectionObserver === "undefined") return undefined;
    const watch = new IntersectionObserver(([e]) => { if (e.isIntersecting) near.current(); }, { rootMargin: "600px 0px" });
    watch.observe(mark.current);
    return () => watch.disconnect();
  });
  return <div ref={mark} aria-hidden />;
}

/** The #tags this week's posts carry; each opens its posts. */
function TalkedAbout({ tags }: { tags: Feed["tags"] }) {
  if (tags.length === 0) return null;
  return (
    <Section side title="Talked about">
      <ul className="air-feed-tags">
        {tags.map((t) => <li key={t.tag}><Link to="/feed" search={{ q: `#${t.tag}` }} className={ring}><b>#{t.tag}</b><span>{t.posts} {t.posts === 1 ? "post" : "posts"} this week</span></Link></li>)}
      </ul>
    </Section>
  );
}

/** Whom she has muted, with the way back. Only she sees it. */
function Muted({ members }: { members: FeedMember[] }) {
  const mute = useMute(), desk = useDesk();
  if (members.length === 0) return null;
  return (
    <Section side title="Muted">
      <ul className="air-feed-muted">
        {members.map((m) => (
          <li key={m.number}>
            <Avatar name={m.name} src={m.image} size="md" /><span>{m.name}</span>
            <TextButton look="tool" disabled={mute.isPending} aria-label={`Unmute ${m.name}`}
              onClick={() => mute.mutate({ member: m.number, on: false }, { onSuccess: () => desk.say(`${firstName(m.name)}’s posts are back in your feed`, true), onError: (error) => desk.say(errorMessage(error)) })}>Unmute</TextButton>
          </li>
        ))}
      </ul>
    </Section>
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
    <section aria-labelledby="feed-upgrade" className="air-feed-up twc-c-ink">
      <h2 id="feed-upgrade">Reach every constellation</h2>
      <p>Business members use the chat rooms of all five constellations, come first in search and post their own offers.</p>
      <ButtonLink to="/membership" variant="butter">Upgrade to Business</ButtonLink>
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
      <Avatar name={name} src={own?.avatarUrl} size="3xl" />
      <p className="air-feed-pass-name">{name}</p>
      {caption && <p className="air-feed-pass-cap">{caption}</p>}
      {mine && (
        <dl className="air-feed-pass-tally">
          <div><dt>{mine.posts === 1 ? "post" : "posts"}</dt><dd>{mine.posts}</dd></div>
          <div><dt>{mine.loves === 1 ? "love" : "loves"}</dt><dd>{mine.loves}</dd></div>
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
            <OpenRow media={<Avatar name={m.name} src={m.image} size="xl" />} title={m.name} note={[m.role, m.area].filter(Boolean).join(" · ")}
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
    <Section side title="Coming up" action={<p className="air-feed-go"><TextLink look="tool" to="/calendar">The calendar</TextLink></p>}>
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
    </Section>
  );
}
