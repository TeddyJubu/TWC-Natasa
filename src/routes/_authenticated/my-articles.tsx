// Her articles (SYE-61): write one (title, words in a small formatting subset, an optional cover), keep it as a draft,
// publish it within her tier's monthly allowance, edit it, take it down. Approved members and admins; the server checks.
import * as React from "react";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppPage } from "@/app/layout/AppLayout";
import { InlineError } from "@/app/layout/app-ui";
import { cn } from "@/index";
import { fieldClass, ring } from "@/app/layout/app-classes";
import { askConfirm } from "@/app/layout/confirm";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { AirShell } from "@/features/account/AirShell";
import { errorMessage } from "@/features/account/helpers";
import { profileQuery, viewerQuery } from "@/features/members/queries";
import { FORMAT_HELP } from "@/features/articles/ArticleBody";
import { MAX_BODY, MAX_TITLE, type MyArticles } from "@/features/articles/format";
import { prepareCover, usePublishArticle, useSaveArticle } from "@/features/articles/mutations";
import { myArticlesQuery } from "@/features/articles/queries";

type Search = { edit?: string };

export const Route = createFileRoute("/_authenticated/my-articles")({
  // A bad value comes back undefined, so the router drops it (audit A-43).
  validateSearch: (raw: Record<string, unknown>): Search => ({ edit: typeof raw.edit === "string" && raw.edit && raw.edit.length <= 64 ? raw.edit : undefined }),
  head: () => ({ meta: [{ title: "My articles — The Women’s Collective" }, { name: "robots", content: "noindex" }] }),
  component: MyArticlesPage,
});

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });

function allowanceLine({ used, limit }: MyArticles["allowance"]) {
  if (limit === null) return `${used} published this month. Your limit is lifted this month.`;
  if (limit === 0) return "Articles come with membership: your tier doesn’t include them.";
  return `${used} of ${limit} published this month.`;
}

function MyArticlesPage() {
  const { user } = Route.useRouteContext();
  const { edit } = Route.useSearch();
  const navigate = useNavigate();
  const own = useQuery(profileQuery(user.id)).data;
  const viewer = useQuery(viewerQuery);
  const member = viewer.data?.member === true || viewer.data?.admin === true;
  const mine = useQuery({ ...myArticlesQuery, enabled: member });
  const name = own?.profile.full_name || user.name || user.email;
  const editing = edit === "new" ? null : mine.data?.articles.find((a) => a.id === edit);
  const open = (id?: string) => void navigate({ to: "/my-articles", search: id ? { edit: id } : {} });

  return (
    <AppPage trail={false}>
      <AirShell
        page="/feed" admin={viewer.data?.admin === true} declined={own?.profile.status === "declined"} name={name} avatar={own?.avatarUrl}
        catalogueNumber={own?.profile.status === "approved" ? own.profile.catalogue_number : null}
      >
        <main id="main" tabIndex={-1} className="outline-none">
          <section className="twc-phd air-feed-phd">
            <div>
              <span className="twc-eyebrow">Members · Articles</span>
              <h1>My <i>articles</i></h1>
              {mine.data && <p className="twc-lede">{allowanceLine(mine.data.allowance)}</p>}
            </div>
          </section>
          <section className="air-sec flex flex-col gap-8">
            {viewer.isPending || (member && mine.isPending) ? <p role="status">Loading…</p>
              : viewer.isError ? <InlineError message="We couldn’t check your membership right now." onRetry={() => void viewer.refetch()} />
              : !member ? <p>Articles are for members. They open once you’re welcomed in.</p>
              : mine.isError ? <InlineError message="We couldn’t load your articles right now." onRetry={() => void mine.refetch()} />
              : edit && edit !== "new" && !editing ? <p>That article isn’t there. <Link to="/my-articles" className="twc-inlink">Back to my articles</Link></p>
              : edit ? <Editor key={edit} article={editing ?? undefined} onDone={() => open()} onClose={() => open()} />
              : (
                <>
                  <div><button type="button" className="twc-btn" onClick={() => open("new")}>Write an article</button></div>
                  {mine.data!.articles.length === 0 ? <p>You haven’t written an article yet.</p> : (
                    <ul className="flex flex-col">
                      {mine.data!.articles.map((a) => (
                        <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-3 border-t border-sb-ink py-4 max-sm:flex-col max-sm:items-stretch">
                          <div className="min-w-0">
                            <Link to="/articles/$slug" params={{ slug: a.slug }} className="twc-link twc-hit font-serif text-2xl leading-tight [overflow-wrap:anywhere]">{a.title}</Link>
                            <p className="text-sm">{a.status === "published" ? `Published${a.publishedAt ? ` ${day(a.publishedAt)}` : ""}` : a.publishedAt ? "Taken down" : "Draft"}</p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <button type="button" className="twc-btn twc-btn--outline twc-btn--sm" onClick={() => open(a.id)}>Edit</button>
                            <PublishButton id={a.id} published={a.status === "published"} />
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
          </section>
        </main>
      </AirShell>
    </AppPage>
  );
}

function PublishButton({ id, published }: { id: string; published: boolean }) {
  const publish = usePublishArticle();
  return (
    <span className="flex flex-col items-end gap-1 max-sm:contents">
      <button type="button" className="twc-btn twc-btn--sm" disabled={publish.isPending} onClick={() => publish.mutate({ id, on: !published })}>
        {published ? "Unpublish" : "Publish"}
      </button>
      {publish.error && <span role="alert" className="max-w-[320px] text-sm max-sm:basis-full">{errorMessage(publish.error)}</span>}
    </span>
  );
}

function Editor({ article, onDone, onClose }: { article?: MyArticles["articles"][number]; onDone: (id: string) => void; onClose: () => void }) {
  const save = useSaveArticle();
  const [title, setTitle] = React.useState(article?.title ?? "");
  const [body, setBody] = React.useState(article?.body ?? "");
  const [cover, setCover] = React.useState<File | null>(null);
  const [removeCover, setRemoveCover] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  // Opening the editor replaces the button that opened it: focus starts in its first field.
  const titleField = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { titleField.current?.focus(); }, []);
  const dirty = title !== (article?.title ?? "") || body !== (article?.body ?? "") || !!cover || removeCover;
  useUnsavedGuard(dirty && !save.isPending && !save.isSuccess, "this article");
  // Back keeps the page (only the search changes), which the guard lets through: it asks here instead.
  const close = async () => {
    if (dirty && !(await askConfirm("Leave this article? Your unsaved changes to this article will be lost.", "Leave", true, "Stay"))) return;
    onClose();
  };
  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const ready = await prepareCover(file);
    setProblem(ready.problem ?? null);
    if (ready.file) { setCover(ready.file); setRemoveCover(false); }
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);
    save.mutate({ id: article?.id, title, body, cover, removeCover }, { onSuccess: (saved) => onDone(saved.id) });
  };
  return (
    <form onSubmit={submit} className="flex max-w-[760px] flex-col gap-5" aria-label={article ? "Edit article" : "New article"}>
      <label className="flex flex-col gap-1.5">
        <span className="font-medium">Title</span>
        <input ref={titleField} className={fieldClass} value={title} maxLength={MAX_TITLE} required onChange={(e) => setTitle(e.target.value)} />
      </label>
      {/* The hint sits outside the label: it describes the field, it isn't part of its name (MEM-16). */}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="article-body" className="font-medium">Your article</label>
        <textarea id="article-body" className={`${fieldClass} min-h-[360px]`} value={body} maxLength={MAX_BODY} required onChange={(e) => setBody(e.target.value)} aria-describedby="article-format" />
        <span id="article-format" className="text-sm">{FORMAT_HELP}</span>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="font-medium">Cover photo (optional)</span>
        <input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Cover photo" onChange={(e) => void pick(e)}
          className="min-h-11 max-w-full text-sm file:mr-3 file:min-h-11 file:rounded-full file:border-[1.5px] file:border-solid file:border-sb-ink file:bg-transparent file:px-4 file:font-semibold" />
        {cover ? <span className="text-sm">New cover: {cover.name}</span>
          : article?.cover && !removeCover ? (
            <span className="flex items-center gap-3 text-sm">
              <img src={article.cover} alt="" className="h-16 w-24 border border-sb-ink object-cover" />
              <button type="button" className={cn("air-link", ring)} onClick={() => setRemoveCover(true)}>Remove the cover</button>
            </span>
          ) : null}
      </div>
      {(problem || save.error) && <p role="alert" className="text-sm">{problem ?? errorMessage(save.error)}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="submit" className="twc-btn" disabled={save.isPending}>{save.isPending ? "Saving…" : article ? "Save changes" : "Save as draft"}</button>
        <button type="button" className="twc-btn twc-btn--outline" onClick={() => void close()}>Back to my articles</button>
      </div>
      {!article && <p className="text-sm">It stays a draft, seen only by you, until you publish it.</p>}
    </form>
  );
}
