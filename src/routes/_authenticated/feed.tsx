// The members' newsfeed (DESIGN.md "Newsfeed"), the canvas's feed(): its page head, the composer, filters and the posts,
// newest first, with the side column (her constellation, what's coming up, her channels in the rooms, neighbors to meet,
// her card, and for a Member what Business adds). Approved
// members and admins only.
import * as React from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { cn, type MemberProfile } from "@/index";
import { AppPage } from "@/app/layout/AppLayout";
import { ring } from "@/app/layout/app-classes";
import { AirShell } from "@/features/account/AirShell";
import { DeclinedSlot } from "@/features/account/shared";
import { eventsQuery, rsvpsQuery } from "@/features/events/queries";
import { eventWhen } from "@/features/events/format";
import { OutsideRsvpLink } from "@/features/cal/ui";
import { introsQuery, profileQuery, viewerQuery, type ProfileData } from "@/features/members/queries";
import { MemberDialog } from "@/features/members/MemberDialog";
import { Composer } from "@/features/feed/Composer";
import { FeedPost } from "@/features/feed/FeedPost";
import { ProfileLinks } from "@/features/feed/profile-links";
import { feedQuery } from "@/features/feed/queries";
import { OPEN_CHANNELS } from "@/features/rooms/channels";
import { WeeklyFeedItem } from "@/features/weekly/WeeklyQuestion";
import { areaOfPlace } from "@/features/applications/schema";
import type { FeedFilter } from "@/features/feed/kinds";
import { LockedWording } from "@/features/membership/LockedWording";
import { Avatar, ButtonLink, Chip, Empty, FilterPills, Icon, LoadError, Loading, Notice, OpenRow, QueryGate, Section, ShowMore, TextLink } from "@/ui";

export const Route = createFileRoute("/_authenticated/feed")({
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
const COMING_UP = 4;
/** Channels in the side column, the prototype's six. */
const CHANNELS_SHOWN = 6;

function FeedPage() {
  const { user } = Route.useRouteContext();
  const own = useQuery(profileQuery(user.id)).data;
  const viewer = useQuery(viewerQuery);
  const member = viewer.data?.member === true || viewer.data?.admin === true;
  // The chat rooms come with the directory (Tiers §2): not on the guest tier.
  const rooms = member && !viewer.data?.locked?.directory;
  const name = own?.profile.full_name || user.name || user.email;
  const hood = own?.profile.neighborhood ?? null;
  const area = areaOfPlace(hood);
  const [filter, setFilter] = React.useState<FeedFilter>("all");
  const [openMember, setOpenMember] = React.useState<MemberProfile | null>(null);
  const feed = useInfiniteQuery({ ...feedQuery(filter), enabled: member });
  const pages = feed.data?.pages ?? [];
  const posts = pages.flatMap((p) => p.posts);
  const head = pages[0];
  const today = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "America/New_York" });

  const filters: [FeedFilter, string][] = [["all", "All posts"], ...(hood ? [["hood", hood] as [FeedFilter, string]] : []), ["asks", "Asks & offers"], ["gatherings", "Events"]];

  return (
    <AppPage trail={false}>
      <AirShell
        page="/feed" admin={viewer.data?.admin === true} declined={own?.profile.status === "declined"} name={name} avatar={own?.avatarUrl}
        catalogueNumber={own?.profile.status === "approved" ? own.profile.catalogue_number : null}
      >
        {/* A screen tall, as the member frame's (MemberFrame) is, so the footer never stands in view while the feed loads and
            then drops away (FEED-CLS: the page shifted 0.45 on a desktop and 0.69 on a phone as the posts came). */}
        <main id="main" tabIndex={-1} className="min-h-svh outline-none">
          <section className="twc-phd air-feed-phd">
            <div>
              <span className="twc-eyebrow">{area ? area.name : "Members"} · {today}</span>
              <h1>The <i>feed</i></h1>
              <p className="twc-lede">News, asks, offers and events from members across Brooklyn, Queens and Manhattan.</p>
              {/* Its room is kept while we learn who she is, so the page below doesn't move when it shows. */}
              {(member || viewer.isPending) && (
                <p className={cn("air-feed-write", !member && "invisible")} aria-hidden={!member || undefined} inert={!member || undefined}>
                  <ButtonLink to="/my-articles" variant="outline" size="caps">Write an article</ButtonLink>
                </p>
              )}
            </div>
            {head && <p className="air-feed-note"><span aria-hidden className="air-dot" />{head.week ? `${head.week} new this week` : "Quiet this week"}</p>}
          </section>

          <section className="air-sec">
          <div className="air-two">
          <div className="min-w-0">
            {viewer.isError ? (
              <LoadError message="We couldn’t load the feed right now." onRetry={() => viewer.refetch()} />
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
                {viewer.data.locked?.feedPosts ? <Notice className="text-sm"><p><LockedWording text={viewer.data.locked.feedPosts} /></p></Notice> : <Composer name={name} />}
                <FilterPills label="Filter the feed" size="xs" fills className="air-feed-filters" value={filter} onChange={setFilter} options={filters.map(([value, label]) => ({ value, label }))} />
                {filter === "all" && <WeeklyFeedItem />}
                {/* Post-shaped skeletons where the posts go, so nothing jumps when they land. An older page that fails says
                    so under the list (below), not as the whole read failing. */}
                <QueryGate query={{ data: feed.data, isError: feed.isError && !feed.isFetchNextPageError, refetch: () => feed.refetch() }} what="posts" rows={3} shape="post">
                  {posts.length === 0 ? (
                    <Empty icon="newspaper" title={filter === "all" ? "Nothing posted yet" : "No posts here yet"}>
                      {!viewer.data.locked?.feedPosts && (filter === "all" ? "Be the first: share a win, an ask or an offer." : "Try another filter, or post the first one.")}
                    </Empty>
                  ) : (
                    <div className="air-feed-list">{posts.map((p) => <FeedPost key={p.id} post={p} canReply={!viewer.data.locked?.feedPosts} />)}</div>
                  )}
                </QueryGate>
                {feed.isFetchNextPageError && <LoadError className="mt-4" message="We couldn’t load older posts." onRetry={() => feed.fetchNextPage()} />}
                {posts.length > 0 && (feed.hasNextPage ? (
                  <ShowMore size="compact" className="mt-6" busy={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}><Icon name="arrow-down" />Older posts</ShowMore>
                ) : <p className="air-feed-end">You’re all caught up</p>)}
              </ProfileLinks.Provider>
            )}
          </div>

          {member && (
            <aside aria-label="Your constellation and what’s coming up" className="air-side">
              <Section side title="Your constellation">
                <p className="text-app-muted">{[hood, area?.name].filter(Boolean).join(" · ") || "Choose your neighborhood on your profile."}</p>
                {rooms && <p className="mt-2"><TextLink to="/rooms" className="inline-flex min-h-11 items-center">Who’s online →</TextLink></p>}
                <p className={rooms ? undefined : "mt-2"}><TextLink to="/directory" className="inline-flex min-h-11 items-center">Who’s in the directory →</TextLink></p>
              </Section>
              <ComingUp userId={user.id} />
              {rooms && <Channels />}
              <Neighbors userId={user.id} hood={hood} onOpen={setOpenMember} />
              <FeedPass own={own} name={name} mine={head?.mine} />
              {rooms && !viewer.data?.admin && own?.profile.tier === "member" && <Upgrade />}
              <p className="air-feed-why">Keep it neighborly: wins, asks, offers and events. Cold sales pitches get returned to sender.</p>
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
    <section aria-labelledby="feed-upgrade" className="air-feed-up">
      <h2 id="feed-upgrade">Reach every <i>constellation</i></h2>
      <p>Business members use the chat rooms of all five constellations, come first in directory search and post their own offers.</p>
      <ButtonLink to="/membership" variant="on-cobalt" size="caps">Upgrade to Business</ButtonLink>
    </section>
  );
}

/** Her pass in the colour she picked on /account, with her tally on the feed. Only facts that are set. */
function FeedPass({ own, name, mine }: { own: ProfileData | null | undefined; name: string; mine?: { posts: number; loves: number } }) {
  const p = own?.profile;
  const n = p?.status === "approved" ? p.catalogue_number : null;
  const caption = [p?.specialty || p?.role_title, p?.neighborhood].filter(Boolean).join(" · ");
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
            <OpenRow media={<Avatar name={m.name} src={m.image} size="sm" />} title={m.name} note={[m.role, m.neighborhood].filter(Boolean).join(" · ")}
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
                <p className="air-evlist-m">{when.weekday}, {when.month} {when.day} · {when.time}{e.location && ` · ${e.location}`}</p>
                {going && <Chip tone="ok" className="mt-1.5">You’re going</Chip>}
                {e.rsvp && <p className="mt-1.5"><OutsideRsvpLink rsvp={e.rsvp} title={e.title} className={cn("air-link", ring)} /></p>}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-2"><TextLink to="/calendar" className="inline-flex min-h-11 items-center">The calendar →</TextLink></p>
    </Section>
  );
}
