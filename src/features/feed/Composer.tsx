// The feed's composer (DESIGN.md "Newsfeed"), the canvas's: a label over a square field, then Photo (up to four, each
// with an optional description, which becomes its alt text), what kind of post it is, and Post. The words go as plain text.
import * as React from "react";
import { errorMessage } from "@/features/account/helpers";
import { AVATAR_TYPES } from "@/features/members/mutations";
import { Button, DoneNote, Field, FileButton, FilterPills, FormAlert, Icon, IconButton, Img, Input, Textarea } from "@/ui";
import { FEED_KINDS, KINDS, MAX_ALT, MAX_PHOTOS, MAX_POST, type FeedKind } from "./kinds";
import { photoProblem, preparePhoto, useCreatePost, type DraftPhoto } from "./mutations";

type Picked = DraftPhoto & { url: string };

/** How long "Posted" stays beside Post once her post is in. */
const POSTED_MS = 2400;

export function Composer({ name }: { name: string }) {
  const create = useCreatePost();
  const [kind, setKind] = React.useState<FeedKind>("update");
  const [body, setBody] = React.useState("");
  const [photos, setPhotos] = React.useState<Picked[]>([]);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [posted, setPosted] = React.useState(false);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const first = name.split(/\s+/)[0];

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
  function submit(e: React.FormEvent) {
    e.preventDefault();
    setProblem(null);
    setPosted(false);
    create.mutate({ kind, body: body.trim(), photos }, {
      onSuccess: () => {
        photos.forEach((p) => URL.revokeObjectURL(p.url));
        setBody(""); setPhotos([]); setKind("update");
        setPosted(true);
        field.current?.focus();
      },
    });
  }

  const empty = !body.trim() && photos.length === 0;
  const error = problem ?? (create.isError ? errorMessage(create.error) : null);
  return (
    <form onSubmit={submit} aria-labelledby="compose-title" aria-busy={preparing > 0} className="air-compose">
      <h2 id="compose-title" className="sr-only">Write a post</h2>
      <Field id="compose-body" label="Post to every member">
        <Textarea ref={field} value={body} onChange={(e) => setBody(e.target.value)} maxLength={MAX_POST} rows={3}
          placeholder={`Share news, ask a question, offer help, ${first}…`} />
      </Field>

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
        <FilterPills label="What kind of post" look="words" name="kind" className="air-kinds" value={kind} onChange={setKind} options={FEED_KINDS.map((k) => ({ value: k, label: KINDS[k].label }))} />
        <div className="air-compose-post">
          <DoneNote show={posted}>Posted</DoneNote>
          <Button type="submit" size="compact" disabled={empty || preparing > 0} busy={create.isPending} busyLabel="Posting…">Post</Button>
        </div>
      </div>
    </form>
  );
}
