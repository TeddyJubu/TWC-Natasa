// A post its writer opened to anyone with the link (`audience` public, migration 0096; Natasa's request, 2026-12-23): her
// words, name and photos, for people outside the club, and nothing any other member did with it. Every other address here,
// a members' post or one that never was, gets one answer: a 404 with the way in. The PIN leaves it open (pin-open.ts);
// without the PIN every link loads from the server. Never indexed, and kept by no browser: she may close it at any time.
import { createFileRoute, notFound } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { LoadFailedPage, StatusPage } from "@/app/layout/StatusPages";
import { Icon, JoinButton } from "@/app/layout/twc";
import { loaded, loadFailed, loadedData } from "@/app/loader-outcome";
import { NOT_FOUND_TITLE, canonicalTags } from "@/app/seo";
import { pinlessOn } from "@/app/site-preview";
import { siteUrl } from "@/app/site-url";
import { FeedText } from "@/features/feed/FeedText";
import { postedAgo, postedAt } from "@/features/feed/format";
import { KINDS } from "@/features/feed/kinds";
import { PostPhotos } from "@/features/feed/PostPhotos";
import { publicPostQuery, type PublicPost } from "@/features/feed/queries";
import { opening } from "@/features/feed/text";
import { Avatar, ButtonAnchor } from "@/ui";

export const Route = createFileRoute("/posts_/$id")({
  loader: ({ context, params }) => loaded(async () => {
    const post = params.id.length <= 64 ? await context.queryClient.ensureQueryData(publicPostQuery(params.id)) : null;
    if (!post) throw notFound();
    return post;
  }),
  headers: () => ({ "Cache-Control": "private, no-store" }),
  head: ({ loaderData: post, params }) => {
    if (!post || loadFailed(post)) return { meta: [{ title: post ? "A post · The Women’s Collective" : NOT_FOUND_TITLE }, { name: "robots", content: "noindex" }] };
    const title = `${post.author.name} on The Women’s Collective`;
    const start = opening(post.body, 180, 4);
    const words = (start ? `${start}…` : post.body).replace(/\s+/g, " ").trim() || "A post from the newsfeed of The Women’s Collective.";
    return {
      meta: [
        { title }, { name: "description", content: words }, { name: "robots", content: "noindex" },
        // The picture beside them is the club's logo, the root's own.
        { property: "og:type", content: "article" }, { property: "og:title", content: title }, { property: "og:description", content: words },
        ...canonicalTags(siteUrl(), `/posts/${params.id}`).meta,
      ],
    };
  },
  notFoundComponent: Missing,
  component: SharedPost,
});

/** Into the newsfeed at this post, through sign-in; from the server, which also asks for the PIN where one is needed. */
const inFeed = (id: string) => `/auth?next=${encodeURIComponent(`/feed?post=${id}`)}`;

function Missing() {
  return <Closed id={Route.useParams().id} />;
}

function Closed({ id }: { id: string }) {
  return (
    <StatusPage script="a post" title="We couldn’t open that post." intro="Its writer may share it with members only, or have taken it down. Members can log in to look for it in the newsfeed.">
      <ButtonAnchor href={inFeed(id)}>Log in <Icon name="arrow" className="twc-arrow" /></ButtonAnchor>
      <JoinButton variant="outline" arrow={false}>Apply to join</JoinButton>
    </StatusPage>
  );
}

function SharedPost() {
  return loadFailed(Route.useLoaderData()) ? <LoadFailedPage /> : <PublicPostPage />;
}

function PublicPostPage() {
  const { id } = Route.useParams();
  // The loader's copy until the query has answered in this browser; from then on its answer wins, a null or a failure
  // included, so a post closed since never shows its words again.
  const first = loadedData(Route.useLoaderData());
  const query = useQuery(publicPostQuery(id));
  const post = query.isFetched ? (query.data ?? null) : first;
  if (!post) return <Closed id={id} />;
  return (
    <AppPage>
      <AppNav bare={pinlessOn()} />
      <main id="main" tabIndex={-1} className="outline-none">
        <section className="twc-sec air-shared">
          <p className="twc-eyebrow">From our newsfeed</p>
          <h1 className="twc-display twc-words">Shared by {post.author.name}</h1>
          <Card post={post} />
          <div className="air-shared-in">
            <p className="twc-measure">Members like, comment and answer each other in the newsfeed of The Women’s Collective, a community across Brooklyn, Queens and Manhattan.</p>
            <div className="flex flex-wrap gap-3">
              <JoinButton>Apply to join</JoinButton>
              <ButtonAnchor variant="outline" href={inFeed(id)}>Open it in the newsfeed</ButtonAnchor>
            </div>
          </div>
        </section>
      </main>
      <AppFooter bare={pinlessOn()} />
    </AppPage>
  );
}

function Card({ post }: { post: PublicPost }) {
  const kind = KINDS[post.kind].label;
  return (
    <article className="air-entry" data-kind={post.kind} aria-label={`${kind} from ${post.author.name}`}>
      <header className="air-entry-h">
        <Avatar name={post.author.name} src={post.author.image} size="post" />
        <div className="air-entry-who">
          <span className="air-entry-name">{post.author.name}</span>
          <p className="air-entry-meta"><time dateTime={post.createdAt} title={postedAt(post.createdAt)}>{postedAgo(post.createdAt)}</time>{post.edited && " · Edited"}</p>
        </div>
        {post.kind !== "update" && <p className="air-entry-kind">{kind}</p>}
      </header>
      {post.body && <FeedText body={post.body} plain whole className="air-entry-b" />}
      {post.choices && (
        <div className="air-poll">
          <ul aria-label="Poll">{post.choices.map((c) => <li key={c}><span className="air-poll-c">{c}</span></li>)}</ul>
          <p className="air-poll-note">Members vote in the newsfeed.</p>
        </div>
      )}
      {post.photos.length > 0 && <PostPhotos photos={post.photos} from={post.author.name} />}
      {post.quotes && <p className="air-quote air-quote--gone">It answers another post, which members can read in the newsfeed.</p>}
    </article>
  );
}
