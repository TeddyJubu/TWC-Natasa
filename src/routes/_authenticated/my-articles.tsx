// Her articles (SYE-61): write one (title, words in a small formatting subset, an optional cover), keep it as a draft,
// publish it within her tier's monthly allowance, edit it, take it down. Approved members and admins; the server checks.
import * as React from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { newAttempt } from "@/app/api";
import { AppPage } from "@/app/layout/AppLayout";
import { Button, Choices, Field, FileButton, FormAlert, Img, Input, Loading, LoadError, Textarea, TextButton, TextLink } from "@/ui";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { AirShell } from "@/features/account/AirShell";
import { errorMessage } from "@/features/account/helpers";
import { Locked } from "@/features/account/shared";
import { lockedWording } from "@/features/membership/plans";
import { profileQuery, viewerQuery } from "@/features/members/queries";
import { FORMAT_HELP } from "@/features/articles/ArticleBody";
import { audienceChoice, audienceChoices, PUBLIC_ARTICLE, type Audience } from "@/features/feed/audience";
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
  const mine = useQuery({ ...myArticlesQuery, ...(member ? {} : { enabled: false }) });
  const name = own?.profile.full_name || user.name || user.email;
  const found = edit === "new" ? null : mine.data?.articles.find((a) => a.id === edit);
  // An open editor outlives its article: an admin may remove it while she writes, and her words stay to copy.
  const [opened, setOpened] = React.useState(found);
  if (found && found !== opened) setOpened(found);
  const editing = found ?? (edit && opened?.id === edit ? opened : undefined);
  const open = (id?: string) => void navigate({ to: "/my-articles", search: id ? { edit: id } : {} });
  // Its buttons go with the editor, so focus goes to the page's own first one.
  const land = useFocusLanding();
  const close = (replace: boolean) => {
    land(() => document.getElementById("write-article"));
    // Once saved, the editor's place in her history is the list: Back never opens an empty form for what she has just saved.
    void navigate({ to: "/my-articles", search: {}, replace });
  };

  return (
    <AppPage trail={false}>
      <AirShell
        page="/feed" waiting={viewer.isPending || (member && mine.isPending)} admin={viewer.data?.admin === true} declined={own?.profile.status === "declined"} name={name} avatar={own?.avatarUrl}
        catalogueNumber={own?.profile.status === "approved" ? own.profile.catalogue_number : null}
      >
        <main id="main" tabIndex={-1} className="outline-none">
          <section className="twc-phd">
            <div>
              <span className="twc-eyebrow">Members · Articles</span>
              <h1>My <i>articles</i></h1>
              {mine.data && <p className="twc-lede">{allowanceLine(mine.data.allowance)}</p>}
            </div>
          </section>
          <section className="air-sec flex flex-col gap-8">
            {viewer.isPending || (member && mine.isPending) ? <Loading />
              : viewer.isError && !viewer.data ? <LoadError message="We couldn’t check your membership right now." error={viewer.error} onRetry={() => viewer.refetch()} />
              : !member ? <Locked applied={own?.hasApplication !== false} declined={viewer.data.declined} line={lockedWording("none", "articles")} />
              : mine.isError && !mine.data ? <LoadError message="We couldn’t load your articles right now." error={mine.error} onRetry={() => mine.refetch()} />
              : edit && edit !== "new" && !editing ? <p>That article isn’t there. <TextLink to="/my-articles">Back to my articles</TextLink></p>
              : edit ? <Editor key={edit} to={mine.data!.to} article={editing} gone={!!editing && !found} onDone={() => close(true)} onClose={() => close(false)} />
              : (
                <>
                  <div><Button id="write-article" onClick={() => open("new")}>Write an article</Button></div>
                  {mine.data!.articles.length === 0 ? <p>You haven’t written an article yet.</p> : (
                    <ul className="flex flex-col">
                      {mine.data!.articles.map((a) => (
                        <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-3 border-t border-sb-ink py-4 max-sm:flex-col max-sm:items-stretch">
                          <div className="min-w-0">
                            <TextLink look="quiet" to="/articles/$slug" params={{ slug: a.slug }} className="twc-hit font-serif text-2xl leading-tight [overflow-wrap:anywhere]">{a.title}</TextLink>
                            <p className="text-sm">{a.status === "published" ? `Published${a.publishedAt ? ` ${day(a.publishedAt)}` : ""}` : a.publishedAt ? "Taken down" : "Draft"} · {audienceChoice(mine.data!.to, a.audience).label}</p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <Button variant="outline" size="caps" onClick={() => open(a.id)}>Edit</Button>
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
      <Button size="caps" busy={publish.isPending} busyLabel={published ? "Unpublishing…" : "Publishing…"} onClick={() => publish.mutate({ id, on: !published })}>
        {published ? "Unpublish" : "Publish"}
      </Button>
      {publish.error && <FormAlert className="max-w-[320px] max-sm:basis-full">{errorMessage(publish.error)}</FormAlert>}
    </span>
  );
}

function Editor({ to, article: current, gone, onDone, onClose }: { to: MyArticles["to"]; article?: MyArticles["articles"][number]; /** Removed since she opened it. */ gone: boolean; onDone: (id: string) => void; onClose: () => void }) {
  const save = useSaveArticle();
  const [attempt] = React.useState(newAttempt);
  // What her changes are made over. A newer save from another tab or device is taken for whatever she hasn't touched;
  // where both changed the same thing hers stays on the page, and the server refuses to save it over the other.
  const [article, setArticle] = React.useState(current);
  const [title, setTitle] = React.useState(article?.title ?? "");
  const [body, setBody] = React.useState(article?.body ?? "");
  const [cover, setCover] = React.useState<File | null>(null);
  const [removeCover, setRemoveCover] = React.useState(false);
  // Who can see it: hers once she picks, else as the article stands. An article goes to every member unless she says otherwise.
  const [picked, setPicked] = React.useState<Audience | null>(null);
  const stands = audienceChoice(to, article?.audience ?? "members").value;
  const audience = picked ?? stands;
  // Without a constellation there is nobody "her constellation" would be.
  const choices = audienceChoices(to).filter((c) => c.value !== "area" || to !== null || stands === "area");
  // Holds Save back until the photo she picked is in the draft, as Post is on the newsfeed.
  const [preparing, setPreparing] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  // Opening the editor replaces the button that opened it: focus starts in its first field.
  const titleField = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { titleField.current?.focus(); }, []);
  // "Remove the cover" goes with the cover: focus goes to the button that chooses another.
  const land = useFocusLanding();
  const coverField = React.useRef<HTMLDivElement>(null);
  if (current && article && current !== article && !save.isPending && !save.isSuccess) {
    const mine = { title: title.trim(), body: body.trim() };
    const clash = (field: "title" | "body") => mine[field] !== article[field].trim() && current[field] !== article[field] && current[field].trim() !== mine[field];
    const both = clash("title") || clash("body")
      || ((!!cover || removeCover) && current.cover !== article.cover);
    if (!both) {
      setArticle(current);
      if (mine.title === article.title.trim() || current.title.trim() === mine.title) setTitle(current.title);
      if (mine.body === article.body.trim() || current.body.trim() === mine.body) setBody(current.body);
    }
  }
  const dirty = title !== (article?.title ?? "") || body !== (article?.body ?? "") || !!cover || removeCover || audience !== stands;
  // The address opens the editor (`edit`), so the browser's Back closes it with the page kept: that asks too, and so
  // does this page's own way back. A save on its way is waited for, since it can still fail: only then does it ask. Once
  // saved nothing is lost, whether or not this has been drawn again by then. The words hold still meanwhile.
  const saved = React.useRef(false);
  const saving = React.useRef<Promise<boolean> | undefined>(undefined);
  useUnsavedGuard((dirty || preparing) && !save.isSuccess, "this article", (current, next) => !saved.current && current.edit !== next.edit, () => saving.current);
  // The last photo she picked counts, however long an earlier one takes to be made ready.
  const picks = React.useRef(0);
  const pick = async (file: File) => {
    const turn = ++picks.current;
    setPreparing(true);
    const ready = await prepareCover(file);
    if (turn !== picks.current) return;
    setPreparing(false);
    setProblem(ready.problem ?? null);
    if (ready.file) { setCover(ready.file); setRemoveCover(false); }
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (preparing || gone || save.isPending) return;
    setProblem(null);
    saving.current = new Promise((settled) => save.mutate({ attempt, was: article?.revision, id: article?.id, title, body, cover, removeCover, ...(audience !== stands ? { audience } : {}) }, {
      onSuccess: (done) => { saved.current = true; onDone(done.id); },
      onSettled: () => { saving.current = undefined; settled(saved.current); },
    }));
  };
  return (
    <form onSubmit={submit} className="flex max-w-[760px] flex-col gap-5" aria-label={article ? "Edit article" : "New article"}>
      <Field label="Title">
        <Input ref={titleField} value={title} maxLength={MAX_TITLE} required readOnly={save.isPending} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      {/* The hint describes the field; it isn't part of its name (MEM-16). */}
      <Field label="Your article" id="article-body" hint={FORMAT_HELP}>
        <Textarea className="min-h-[360px]" value={body} maxLength={MAX_BODY} required readOnly={save.isPending} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <div ref={coverField} className="flex flex-col items-start gap-1.5">
        <span className="font-medium">Cover photo (optional)</span>
        <FileButton
          size="md" label={cover || (article?.cover && !removeCover) ? "Choose another photo" : "Choose a photo"} aria-label="Cover photo"
          disabled={save.isPending} busy={preparing} busyLabel="Preparing…" accept="image/jpeg,image/png,image/webp" onFiles={([file]) => void pick(file)}
        />
        {cover ? <span className="text-sm">New cover: {cover.name}</span>
          : article?.cover && !removeCover ? (
            <span className="flex items-center gap-3 text-sm">
              <Img src={article.cover} alt="" className="h-16 w-24 border border-sb-ink object-cover" />
              <TextButton look="tool" disabled={save.isPending} onClick={() => { setRemoveCover(true); land(() => coverField.current?.querySelector("input")); }}>Remove the cover</TextButton>
            </span>
          ) : null}
      </div>
      <div>
        <Choices type="radio" look="rows" name="audience" legend="Who can see it" value={[audience]} disabled={save.isPending} options={choices} onValueChange={([v]) => { if (v) setPicked(v as Audience); }} />
        <p role="status" className="mt-2 text-sm">{audience === "public" && PUBLIC_ARTICLE}</p>
      </div>
      {gone && <FormAlert>This article has been removed, so it can’t be saved. Copy your words to keep them.</FormAlert>}
      {(problem || save.error) && <FormAlert>{problem ?? errorMessage(save.error)}</FormAlert>}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={preparing || gone} busy={save.isPending} busyLabel="Saving…">{article ? "Save changes" : "Save as draft"}</Button>
        <Button variant="outline" onClick={onClose}>Back to my articles</Button>
      </div>
      {!article && <p className="text-sm">It stays a draft, seen only by you, until you publish it.</p>}
    </form>
  );
}
