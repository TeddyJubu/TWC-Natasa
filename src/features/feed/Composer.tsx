// The feed's composer (DESIGN.md "Newsfeed"), a white card with an ink edge: her face beside a label and an open
// field, then Photo (up to four, each with an optional description, which becomes its alt text), what kind of post it is
// as soft pills, and Post. No kind picked is a plain update. The words go as plain text.
import * as React from "react";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { errorMessage } from "@/features/account/helpers";
import { conName, type ConId } from "@/features/directory/constellations";
import { AVATAR_TYPES } from "@/features/members/mutations";
import { Avatar, Button, DoneNote, Field, FieldError, FileButton, FilterPill, FormAlert, Icon, IconButton, Img, Input, Textarea } from "@/ui";
import { KINDS, MAX_ALT, MAX_PHOTOS, MAX_POST, type FeedKind } from "./kinds";
import { photoProblem, preparePhoto, useCreatePost, type DraftPhoto } from "./mutations";

type Picked = DraftPhoto & { url: string };

/** How long "Posted" stays beside Post once her post is in. */
const POSTED_MS = 2400;
/** The kinds she may pick, the canvas's Event first; none of them is an update. */
const PICKS = ["gathering", "ask", "offer"] as const satisfies readonly FeedKind[];

/** `to`: whom her posts reach, as the feed's read says (`postsTo`, src/server/reach.ts); undefined until it has, null
 *  when they reach nobody. `nowhere` then says why and takes the composer's place, unless she has a draft in it: that
 *  stays under the line, with no Post, until her posts reach someone again. `who`: her face beside the field. */
export function Composer({ to, nowhere, who }: { to?: ConId | "everyone" | null; nowhere?: React.ReactNode; who: { name: string; image?: string | null } }) {
  const create = useCreatePost();
  const [kind, setKind] = React.useState<FeedKind>("update");
  const [body, setBody] = React.useState("");
  const [photos, setPhotos] = React.useState<Picked[]>([]);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [posted, setPosted] = React.useState(false);
  // Post pressed with nothing in it: the field says so until there is something.
  const [blank, setBlank] = React.useState(false);
  const field = React.useRef<HTMLTextAreaElement>(null);

  React.useEffect(() => {
    if (!posted) return undefined;
    const t = setTimeout(() => setPosted(false), POSTED_MS);
    return () => clearTimeout(t);
  }, [posted]);

  // Previews are object URLs: let each go when its photo leaves the draft, and all of them on the way out.
  const urls = React.useRef<string[]>([]);
  urls.current = photos.map((p) => p.url);
  React.useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  // A pick waits on its resize, so two picks can overlap: `count` is the draft's size including picks already
  // taken but not yet rendered, and `preparing` holds Post back until every picked photo is in the draft.
  const count = React.useRef(0);
  count.current = photos.length;
  const [preparing, setPreparing] = React.useState(0);
  async function pick(picked: File[]) {
    setPreparing((n) => n + 1);
    try {
      const files = await Promise.all(picked.map(preparePhoto)); // shrunk and upright before the checks and previews
      const bad = files.map(photoProblem).find(Boolean);
      const room = MAX_PHOTOS - count.current;
      setProblem(bad ?? (files.length > room ? `Up to ${MAX_PHOTOS} photos a post.` : null));
      if (bad) return;
      const added = files.slice(0, Math.max(0, room)).map((file) => ({ file, alt: "", url: URL.createObjectURL(file) }));
      count.current += added.length;
      setPhotos((ps) => [...ps, ...added]);
    } finally {
      setPreparing((n) => n - 1);
    }
  }
  function drop(i: number) {
    URL.revokeObjectURL(photos[i].url);
    setPhotos((ps) => ps.filter((_, j) => j !== i));
    setProblem(null);
    // The removed photo's button goes with it: keep her in the draft, on the next photo's description or the field.
    requestAnimationFrame(() => (document.getElementById(`alt-${Math.min(i, photos.length - 2)}`) ?? field.current)?.focus());
  }
  const empty = !body.trim() && photos.length === 0;
  const missing = blank && empty;
  const held = to === null; // her posts reach nobody now
  const drafting = !empty || preparing > 0;
  // The line above a held draft leads to her profile: she is asked before the draft goes with the page.
  useUnsavedGuard(held && drafting, "your post");
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (preparing > 0 || held) return; // a photo is still on its way into the draft, or there is nobody to post to
    setProblem(null);
    setPosted(false);
    if (empty) {
      setBlank(true);
      field.current?.focus();
      return;
    }
    // The feed hasn't said yet whom her posts reach (still loading, or it failed): she never posts to an audience she wasn't told.
    if (!to) return setProblem("We’re still checking who your post goes to. Try again in a moment.");
    create.mutate({ kind, body: body.trim(), photos, to }, {
      onSuccess: () => {
        photos.forEach((p) => URL.revokeObjectURL(p.url));
        // Only what was posted goes from the box: she may have written on meanwhile.
        setBody((now) => (now === body ? "" : now)); setPhotos((now) => now.filter((p) => !photos.includes(p))); setKind("update"); setBlank(false);
        setPosted(true);
        field.current?.focus();
      },
    });
  }

  const error = problem ?? (create.isError ? errorMessage(create.error) : null);
  if (held && !drafting) return nowhere;
  return (
    <>
    {held && nowhere}
    <form onSubmit={submit} aria-labelledby="compose-title" aria-busy={preparing > 0} className="air-compose ui-bare">
      <h2 id="compose-title" className="sr-only">Write a post</h2>
      <div className="air-compose-in">
      <Avatar name={who.name} src={who.image} size="post" />
      <Field id="compose-body" label={held ? "Your draft" : `Post to ${to === "everyone" ? "every member" : to ? conName(to) : "your constellation"}`}>
        <Textarea bare ref={field} value={body} onChange={(e) => { setBody(e.target.value); setBlank(false); }} maxLength={MAX_POST} rows={2}
          aria-invalid={missing || undefined} aria-describedby={missing ? "compose-blank" : undefined} placeholder="Share news, ask a question, offer help…" />
      </Field>
      </div>
      {/* Its line is kept free under the field, so nothing moves when it speaks. */}
      <div className="air-compose-err"><FieldError id="compose-blank">{missing && "Write something first"}</FieldError></div>

      {photos.length > 0 && (
        <ul aria-label="Photos to post" className="air-compose-photos">
          {photos.map((p, i) => (
            <li key={p.url}>
              <Img src={p.url} alt="" />
              <Input id={`alt-${i}`} compact value={p.alt} maxLength={MAX_ALT} placeholder="Describe it (optional)" aria-label={`Describe photo ${i + 1} (optional)`}
                onChange={(e) => setPhotos((ps) => ps.map((x, j) => (j === i ? { ...x, alt: e.target.value } : x)))} />
              <IconButton look="corner" lean="turn" label={`Remove photo ${i + 1}`} onClick={() => drop(i)} className="air-compose-x">
                <Icon name="x" />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      {error && <FormAlert>{error}</FormAlert>}

      <div className="air-compose-foot">
        <FileButton link="quiet" label="Photo" aria-label={`Photos (up to ${MAX_PHOTOS})`} multiple accept={AVATAR_TYPES.join(",")} onFiles={(files) => void pick(files)}
          disabled={photos.length >= MAX_PHOTOS} busy={preparing > 0} busyLabel="Preparing…" />
        <div role="group" aria-label="What kind of post" className="air-kinds">
          {PICKS.map((k) => <FilterPill key={k} look="soft" pressed={kind === k} onClick={() => setKind(kind === k ? "update" : k)}>{KINDS[k].label}</FilterPill>)}
        </div>
        <div className="air-compose-post">
          <DoneNote show={posted}>Posted</DoneNote>
          {/* Its busy words are a node, so the pill is as narrow as its word at rest; it grows to the left, over nothing. */}
          {!held && <Button type="submit" disabled={preparing > 0} busy={create.isPending} busyLabel={<>Posting…</>}>Post</Button>}
        </div>
      </div>
    </form>
    </>
  );
}
