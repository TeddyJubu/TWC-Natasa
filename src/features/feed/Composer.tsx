// The feed's composer (DESIGN.md "Newsfeed"), a white card with an ink edge: her face beside a label and an open
// field, then Photo (up to four, each with an optional description, which becomes its alt text), what kind of post it is
// as soft pills, who can see it (AudienceMenu; her constellation unless she says otherwise, and again after each post),
// and Post. No kind picked is a plain update. The words go as plain text; an @ lists the members who will
// read it (use-mentions.tsx). A poll takes the photos' place, and `quote` is the post it stands on, in a dialog (desk.tsx).
import * as React from "react";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { errorMessage } from "@/features/account/helpers";
import { cn } from "@/index";
import type { ConId } from "@/features/directory/constellations";
import { AVATAR_TYPES } from "@/features/members/mutations";
import { Avatar, Button, DoneNote, Field, FieldError, FileButton, FilterPill, FilterPills, FormAlert, Icon, IconButton, Img, Input, TextButton, Textarea } from "@/ui";
import { audienceChoice, PUBLIC_POST, type Audience } from "./audience";
import { AudienceMenu } from "./AudienceMenu";
import { KINDS, MAX_ALT, MAX_CHOICE, MAX_CHOICES, MAX_PHOTOS, MAX_POST, MIN_CHOICES, POLL_DAYS, type FeedKind, type NewPoll } from "./kinds";
import { photoProblem, preparePhoto, useCreatePost, type DraftPhoto } from "./mutations";
import { QuoteCard } from "./PostParts";
import type { QuotedPost } from "./queries";
import { useMentions } from "./use-mentions";

type Picked = DraftPhoto & { url: string };

/** How long "Posted" stays beside Post once her post is in. */
const POSTED_MS = 2400;
/** The words left are counted once this few are. */
const COUNT_FROM = 200;
/** The kinds she may pick, the canvas's Event first; none of them is an update. */
const PICKS = ["gathering", "ask", "offer"] as const satisfies readonly FeedKind[];

/** `to`: whom her posts reach, as the feed's read says (`postsTo`, src/server/reach.ts); undefined until it has, null
 *  when they reach nobody. `nowhere` then says why and takes the composer's place, unless she has a draft in it: that
 *  stays under the line, with no Post, until her posts reach someone again. `who`: her face beside the field.
 *  `quote`: the post hers stands on; `onPosted` then closes the dialog round it, and `onDraft` tells it whether there is something to lose. */
export function Composer({ to, nowhere, who, quote, onPosted, onDraft }: { to?: ConId | "everyone" | null; nowhere?: React.ReactNode; who: { name: string; image?: string | null }; quote?: QuotedPost; onPosted?: () => void; onDraft?: (drafting: boolean) => void }) {
  const create = useCreatePost();
  const id = quote ? "quote" : "compose"; // two composers can be on the page: hers, and one that quotes
  const [poll, setPoll] = React.useState<NewPoll | null>(null);
  const [kind, setKind] = React.useState<FeedKind>("update");
  const [body, setBody] = React.useState("");
  const [photos, setPhotos] = React.useState<Picked[]>([]);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [posted, setPosted] = React.useState(false);
  // Post pressed with nothing in it: the field says so until there is something.
  const [blank, setBlank] = React.useState(false);
  const [chosen, setChosen] = React.useState<Audience>("area");
  const seen = audienceChoice(to, chosen);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const mentions = useMentions({ value: body, onValue: setBody, audience: seen.value, field });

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
    requestAnimationFrame(() => (document.getElementById(`${id}-alt-${Math.min(i, photos.length - 2)}`) ?? field.current)?.focus());
  }
  const empty = !body.trim() && photos.length === 0;
  const missing = blank && (poll ? !body.trim() : empty);
  const held = to === null; // her posts reach nobody now
  const drafting = !empty || preparing > 0 || !!poll?.choices.some((c) => c.trim());
  React.useEffect(() => { onDraft?.(drafting); }, [drafting, onDraft]);
  // The line above a held draft leads to her profile: she is asked before the draft goes with the page.
  useUnsavedGuard(held && drafting, "your post");
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (preparing > 0 || held) return; // a photo is still on its way into the draft, or there is nobody to post to
    setProblem(null);
    setPosted(false);
    if (empty || (poll && !body.trim())) {
      setBlank(true);
      field.current?.focus();
      return;
    }
    const choices = poll?.choices.map((c) => c.trim()).filter(Boolean) ?? [];
    if (poll && choices.length < MIN_CHOICES) {
      setProblem(`A poll needs at least ${MIN_CHOICES} choices.`);
      document.getElementById(`${id}-choice-${poll.choices.findIndex((c) => !c.trim())}`)?.focus();
      return;
    }
    // The feed hasn't said yet whom her posts reach (still loading, or it failed): she never posts to an audience she wasn't told.
    if (!to) return setProblem("We’re still checking who your post goes to. Try again in a moment.");
    const named = mentions.numbers(body);
    create.mutate({ kind, body: body.trim(), photos, to, audience: seen.value, ...(named.length ? { mentions: named } : {}), ...(quote ? { quote: quote.id } : {}), ...(poll ? { poll: { ...poll, choices } } : {}) }, {
      onSuccess: () => {
        photos.forEach((p) => URL.revokeObjectURL(p.url));
        // Only what was posted goes from the box: she may have written on meanwhile.
        setBody((now) => (now === body ? "" : now)); setPhotos((now) => now.filter((p) => !photos.includes(p))); setKind("update"); setChosen("area"); setBlank(false); setPoll(null);
        if (onPosted) return onPosted();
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
    <form onSubmit={submit} aria-labelledby={`${id}-title`} aria-busy={preparing > 0} className={cn("air-compose ui-bare", quote && "is-quote")}
      onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.requestSubmit(); } }}>
      {quote ? <p id={`${id}-title`} className="sr-only">Write your post</p> : <h2 id={`${id}-title`} className="sr-only">Write a post</h2>}
      <div className="air-compose-in">
      <Avatar name={who.name} src={who.image} size="post" />
      <div className="relative min-w-0">
      <Field id={`${id}-body`} label={held ? "Your draft" : `Post to ${seen.to}`}>
        <Textarea {...mentions.props} bare ref={field} value={body} onChange={(e) => { setBody(e.target.value); setBlank(false); }} maxLength={MAX_POST} rows={2}
          aria-invalid={missing || undefined} aria-describedby={missing ? `${id}-blank` : undefined} placeholder={poll ? "Ask your question…" : quote ? "Add your thoughts…" : "Share news, ask a question, offer help…"} />
      </Field>
      {mentions.list}
      </div>
      </div>
      {/* Its line is kept free under the field, so nothing moves when it speaks. */}
      <div className="air-compose-err"><FieldError id={`${id}-blank`}>{missing && (poll ? "Ask your question first" : "Write something first")}</FieldError></div>

      {poll && <PollFields id={id} poll={poll} onChange={setPoll} onRemove={() => { setPoll(null); setProblem(null); field.current?.focus(); }} />}
      {quote && <QuoteCard post={quote} still />}

      {photos.length > 0 && (
        <ul aria-label="Photos to post" className="air-compose-photos">
          {photos.map((p, i) => (
            <li key={p.url}>
              <Img src={p.url} alt="" />
              <Input id={`${id}-alt-${i}`} compact value={p.alt} maxLength={MAX_ALT} placeholder="Describe it (optional)" aria-label={`Describe photo ${i + 1} (optional)`}
                onChange={(e) => setPhotos((ps) => ps.map((x, j) => (j === i ? { ...x, alt: e.target.value } : x)))} />
              <IconButton look="corner" lean="turn" label={`Remove photo ${i + 1}`} onClick={() => drop(i)} className="air-compose-x">
                <Icon name="x" />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      {error && <FormAlert>{error}</FormAlert>}
      {/* Always there, so a screen reader hears it come. */}
      <p role="status" className="air-compose-who-note">{!held && seen.value === "public" && PUBLIC_POST}</p>

      <div className="air-compose-foot">
        <FileButton link="quiet" label="Photo" aria-label={`Photos (up to ${MAX_PHOTOS})`} multiple accept={AVATAR_TYPES.join(",")} onFiles={(files) => void pick(files)}
          disabled={photos.length >= MAX_PHOTOS || !!poll} busy={preparing > 0} busyLabel="Preparing…" />
        {!quote && !poll && (
          <TextButton look="quiet" className="air-compose-tool" disabled={photos.length > 0 || preparing > 0}
            onClick={() => { setPoll({ choices: ["", ""], days: 1 }); setProblem(null); requestAnimationFrame(() => (body.trim() ? document.getElementById(`${id}-choice-0`) : field.current)?.focus()); }}>
            <Icon name="chart-no-axes-column" className="size-3.75" />Poll
          </TextButton>
        )}
        <div role="group" aria-label="What kind of post" className="air-kinds">
          {PICKS.map((k) => <FilterPill key={k} look="soft" pressed={kind === k} onClick={() => setKind(kind === k ? "update" : k)}>{KINDS[k].label}</FilterPill>)}
        </div>
        {!held && <AudienceMenu to={to} value={seen.value} onChange={setChosen} disabled={create.isPending} />}
        <div className="air-compose-post">
          {MAX_POST - body.length <= COUNT_FROM && <span className="air-compose-left">{MAX_POST - body.length} left</span>}
          <DoneNote show={posted}>Posted</DoneNote>
          {/* Its busy words are a node, so the pill is as narrow as its word at rest; it grows to the left, over nothing. */}
          {!held && <Button type="submit" disabled={preparing > 0} busy={create.isPending} busyLabel={<>Posting…</>}>Post</Button>}
        </div>
      </div>
    </form>
    </>
  );
}

const daysLabel = (days: number) => (days === 1 ? "1 day" : days === 7 ? "1 week" : `${days} days`);

/** The poll under her question: two to four choices, and how long it stays open. */
function PollFields({ id, poll, onChange, onRemove }: { id: string; poll: NewPoll; onChange: (poll: NewPoll) => void; onRemove: () => void }) {
  const set = (choices: string[]) => onChange({ ...poll, choices });
  const more = poll.choices.length < MAX_CHOICES;
  return (
    <fieldset className="air-compose-poll">
      <legend>Poll</legend>
      {poll.choices.map((choice, i) => (
        <div key={i} className="air-compose-choice">
          <Input id={`${id}-choice-${i}`} compact value={choice} maxLength={MAX_CHOICE} placeholder={`Choice ${i + 1}`} aria-label={`Choice ${i + 1}`} autoComplete="off"
            onChange={(e) => set(poll.choices.map((c, j) => (j === i ? e.target.value : c)))} />
          {poll.choices.length > MIN_CHOICES && (
            <IconButton look="plain" lean="turn" label={`Remove choice ${i + 1}`} onClick={() => {
              set(poll.choices.filter((_, j) => j !== i));
              requestAnimationFrame(() => document.getElementById(`${id}-choice-${Math.max(0, i - 1)}`)?.focus());
            }}><Icon name="x" className="size-4" /></IconButton>
          )}
        </div>
      ))}
      {more && <TextButton look="quiet" className="air-compose-tool" onClick={() => { set([...poll.choices, ""]); requestAnimationFrame(() => document.getElementById(`${id}-choice-${poll.choices.length}`)?.focus()); }}><Icon name="plus" className="size-3.75" />Add a choice</TextButton>}
      <div className="air-compose-poll-foot">
        <span id={`${id}-open`}>Open for</span>
        <FilterPills labelledBy={`${id}-open`} look="chip" value={poll.days} onChange={(days) => onChange({ ...poll, days })} options={POLL_DAYS.map((d) => ({ value: d, label: daysLabel(d) }))} />
        <TextButton look="quiet" className="air-compose-tool" onClick={onRemove}>Remove poll</TextButton>
      </div>
    </fieldset>
  );
}
