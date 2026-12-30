// One member's article (SYE-61), for whom its writer chose (`audience`, migration 0096): her constellation, every member,
// or anyone with this link. A visitor who may not read it gets a sign-in note, never its words, and a member the note
// that it is for another constellation. noindex, a public one too, until the Lexicon's "everyone" switch is on. The PIN
// leaves the address open (pin-open.ts), so a public one opens for anyone; without the PIN its links load from the server.
import { Link, createFileRoute, notFound, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { NotFound } from "@/app/layout/StatusPages";
import { NOT_FOUND_TITLE, canonicalTags } from "@/app/seo";
import { pinlessOn } from "@/app/site-preview";
import { siteUrl } from "@/app/site-url";
import { ShareMenu } from "@/app/share/ShareMenu";
import { askConfirm } from "@/app/layout/confirm";
import { ConfirmHost } from "@/app/layout/ConfirmHost";
import { ArticleBody } from "@/features/articles/ArticleBody";
import { useLiftArticleLimit, useRemoveArticle } from "@/features/articles/mutations";
import { articleQuery } from "@/features/articles/queries";
import type { ArticleView } from "@/features/articles/format";
import { Button, ButtonLink, FormAlert, Img } from "@/ui";

const SITE = "The Women’s Collective";

export const Route = createFileRoute("/articles_/$slug")({
  loader: async ({ context, params }) => {
    const read = await context.queryClient.ensureQueryData(articleQuery(params.slug));
    if (!read) throw notFound();
    return read;
  },
  // A member's article, or a note that depends on who is signed in: no browser keeps it for Back or a reopened tab.
  headers: () => ({ "Cache-Control": "private, no-store" }),
  head: ({ loaderData, params }) => {
    if (!loaderData) return { meta: [{ title: NOT_FOUND_TITLE }, { name: "robots", content: "noindex" }] };
    const a = loaderData && "article" in loaderData ? loaderData.article : null;
    return {
      meta: [
        { title: a ? `${a.title} — ${SITE}` : `Article — ${SITE}` },
        ...(a ? [{ name: "description", content: a.excerpt }] : []),
        // What a chat app or a social site shows for a link anyone may open, beside the club's logo (the root's picture).
        ...(a?.audience === "public" ? [
          { property: "og:type", content: "article" }, { property: "og:title", content: a.title }, { property: "og:description", content: a.excerpt }, ...canonicalTags(siteUrl(), `/articles/${params.slug}`).meta,
        ] : []),
        ...(a?.indexable ? [] : [{ name: "robots", content: "noindex" }]),
      ],
    };
  },
  notFoundComponent: NotFound,
  component: ArticlePage,
});

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });

function ArticlePage() {
  const { slug } = Route.useParams();
  // The loader's copy (the server's render) only until the query has answered in this browser; from then on its
  // answer wins, a null or a failure included, so a read that is now refused never shows the old words.
  const loaded = Route.useLoaderData();
  const query = useQuery(articleQuery(slug));
  const read = query.isFetched ? (query.data ?? null) : loaded;
  if (!read) return <NotFound />;
  return (
    <AppPage>
      <AppNav bare={pinlessOn()} />
      <main id="main" tabIndex={-1} className="outline-none">
        {"article" in read ? <Article article={read.article} /> : "elsewhere" in read ? (
          <section className="twc-sec flex flex-col items-start gap-4">
            <p className="twc-eyebrow">Article</p>
            <h1 className="twc-display">For another constellation</h1>
            <p className="twc-measure">Its writer shares this article with the members of her constellation. <Link to="/feed" className="twc-inlink">Back to the newsfeed</Link></p>
          </section>
        ) : (
          <section className="twc-sec flex flex-col items-start gap-4">
            <p className="twc-eyebrow">Article</p>
            <h1 className="twc-display">For members, for now</h1>
            <p className="twc-measure">Members of the Collective can read this article. <Link to="/auth" search={{ next: `/articles/${slug}` }} className="twc-inlink">Log in</Link> to read it, or <Link to="/join" className="twc-inlink">apply to join</Link>.</p>
          </section>
        )}
      </main>
      <AppFooter bare={pinlessOn()} />
    </AppPage>
  );
}

function Article({ article: a }: { article: ArticleView }) {
  return (
    <article className="twc-sec flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <p className="twc-eyebrow">{a.status === "draft" ? "Draft: only you can see this" : "Article"}</p>
        <h1 className="twc-display twc-words [overflow-wrap:anywhere] max-sm:text-balance">{a.title}</h1>
        <p className="text-sm">
          By {a.author.slug ? <Link to="/members/$slug" params={{ slug: a.author.slug }} className="twc-link">{a.author.name}</Link> : a.author.name}
          {a.publishedAt && <> · <time dateTime={a.publishedAt}>{day(a.publishedAt)}</time></>}
        </p>
        {a.status === "published" && <ShareMenu kind="article" audience={a.audience} path={`/articles/${a.slug}`} look="button" className="self-start" hint={a.mine && a.audience !== "public" ? "To share it outside the club, press Edit and choose who can see it." : undefined} />}
      </header>
      <Img src={a.cover} alt="" className="w-full max-w-[880px] border border-sb-ink object-cover" />
      <ArticleBody body={a.body} />
      {(a.mine || a.admin) && <Controls article={a} />}
    </article>
  );
}

function Controls({ article: a }: { article: ArticleView }) {
  const navigate = useNavigate();
  const remove = useRemoveArticle();
  const lift = useLiftArticleLimit();
  const removeIt = async () => {
    if (!(await askConfirm("Remove this article for good? Its feed post goes with it. This is logged.", "Remove article", true))) return;
    remove.mutate(a.id, { onSuccess: () => void navigate({ to: "/feed" }) });
  };
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-sb-ink pt-4">
      <ConfirmHost />
      {a.mine && <ButtonLink to="/my-articles" search={{ edit: a.id }} variant="outline" size="caps">Edit</ButtonLink>}
      {a.admin && !a.mine && <Button variant="outline" size="caps" busy={remove.isPending} busyLabel="Removing…" onClick={() => void removeIt()}>Remove article</Button>}
      {a.admin && !a.mine && a.authorId && (
        <Button variant="outline" size="caps" busy={lift.isPending} done={lift.isSuccess} disabled={lift.isSuccess} onClick={() => lift.mutate(a.authorId!)}>
          {lift.isSuccess ? "Her limit is lifted this month" : "Lift her monthly limit"}
        </Button>
      )}
      {(remove.error || lift.error) && <FormAlert className="basis-full">{(remove.error ?? lift.error)!.message}</FormAlert>}
    </div>
  );
}
