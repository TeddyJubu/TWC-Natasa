// What a post opens over the page: the composer to quote it, a report, who can see it (her own), its photos full size, and the one message at the
// foot. They belong to the page and not to the post, so they stay when the list under them is read again.
import * as React from "react";
import { Choices, Button, Dialog, DialogClose, DialogPresence, DialogShell, IconButton, Icon, Img, useToast } from "@/ui";
import { askConfirm } from "@/app/layout/confirm";
import { errorMessage } from "@/features/account/helpers";
import { Composer } from "./Composer";
import { audienceChoice, audienceChoices, PUBLIC_POST, type Audience, type PostsTo } from "./audience";
import { DeskContext, type Desk } from "./desk-context";
import { REASONS, REPORT_REASONS, type ReportReason } from "./kinds";
import { useReport, useSetAudience } from "./mutations";
import type { FeedPhoto, FeedPost } from "./queries";

export function FeedDesk({ to, who, children }: Pick<React.ComponentProps<typeof Composer>, "to" | "who"> & { children: React.ReactNode }) {
  const { toast, toastNode } = useToast();
  const [quoting, quote] = React.useState<FeedPost | null>(null);
  const draft = React.useRef(false);
  const holds = React.useCallback((drafting: boolean) => { draft.current = drafting; }, []);
  const closeQuote = async () => { if (!draft.current || (await askConfirm("Leave this post? What you wrote will be lost.", "Leave", true, "Keep writing"))) quote(null); };
  const [reporting, report] = React.useState<FeedPost | null>(null);
  const [showing, audience] = React.useState<FeedPost | null>(null);
  const [looking, setLooking] = React.useState<{ post: FeedPost; at: number } | null>(null);
  const desk = React.useMemo<Desk>(() => ({ say: (message, done) => toast(message, { done }), quote, report, audience, look: (post, at) => setLooking({ post, at }) }), [toast]);
  return (
    <DeskContext.Provider value={desk}>
      {children}
      <DialogPresence when={quoting}>{(post) => (
        <Dialog title="Quote this post" onClose={() => void closeQuote()} closeOnOutsidePress={false}>
          <Composer to={to} who={who} quote={post} onDraft={holds} onPosted={() => { quote(null); desk.say("Posted", true); }} />
        </Dialog>
      )}</DialogPresence>
      <DialogPresence when={reporting}>{(post) => <Report post={post} onClose={() => report(null)} onSent={() => { report(null); desk.say("Thank you. The club will take a look.", true); }} />}</DialogPresence>
      <DialogPresence when={showing}>{(post) => <WhoCanSee post={post} to={to} onClose={() => audience(null)} onSaved={(next) => { audience(null); desk.say(SAVED[next], true); }} />}</DialogPresence>
      <DialogPresence when={looking}>{({ post, at }) => <PhotoViewer photos={post.photos} from={post.author.name} start={at} onClose={() => setLooking(null)} />}</DialogPresence>
      {toastNode}
    </DeskContext.Provider>
  );
}

const SAVED: Record<Audience, string> = {
  area: "Saved. Only your constellation can see it now.", members: "Saved. Every member can see it now.", public: "Saved. Anyone with the link can read it now: Share sends it.",
};

/** Who can see her own post, changed at any time; narrower shuts its public page at once. */
function WhoCanSee({ post, to, onClose, onSaved }: { post: FeedPost; to: PostsTo; onClose: () => void; onSaved: (audience: Audience) => void }) {
  const now = audienceChoice(to, post.audience).value;
  const [chosen, setChosen] = React.useState<Audience>(now);
  const save = useSetAudience(post.id);
  return (
    <Dialog size="sm" title="Who can see this post" onClose={onClose} busy={save.isPending} error={save.isError && errorMessage(save.error)}
      onSubmit={(e) => { e.preventDefault(); if (chosen === now) onClose(); else save.mutate(chosen, { onSuccess: () => onSaved(chosen) }); }}
      footer={<><DialogClose>Cancel</DialogClose><Button type="submit" size="compact" busy={save.isPending} busyLabel="Saving…">Save</Button></>}
    >
      <Choices type="radio" look="rows" name="audience" legend="Who can see it" className="[&>legend]:sr-only" value={[chosen]} options={audienceChoices(to)} onValueChange={([v]) => { if (v) setChosen(v as Audience); }} />
      <p role="status" className="mt-3 text-sm">{chosen === "public" ? PUBLIC_POST : post.audience === "public" ? "Its link will stop working for people outside the Collective." : ""}</p>
    </Dialog>
  );
}

function Report({ post, onClose, onSent }: { post: FeedPost; onClose: () => void; onSent: () => void }) {
  const [reason, setReason] = React.useState<ReportReason | null>(null);
  const send = useReport();
  return (
    <Dialog size="sm" title="Report this post" description={`${post.author.name} won’t be told, and neither will anyone else who reads it. Only the club’s admins see a report, without your name.`}
      onClose={onClose} busy={send.isPending} error={send.isError && errorMessage(send.error)}
      onSubmit={(e) => { e.preventDefault(); if (reason) send.mutate({ postId: post.id, reason }, { onSuccess: onSent }); }}
      footer={<><DialogClose>Cancel</DialogClose><Button type="submit" size="compact" busy={send.isPending} busyLabel="Sending…">Send report</Button></>}
    >
      <Choices type="radio" look="rows" name="reason" legend="What’s wrong with it?" required options={REPORT_REASONS.map((value) => ({ value, label: REASONS[value] }))}
        onValueChange={([v]) => setReason((v as ReportReason | undefined) ?? null)} />
    </Dialog>
  );
}

/** One post's photos, one at a time over the dimmed page; the arrow keys, a swipe or the two buttons turn them. */
export function PhotoViewer({ photos, from, start = 0, onClose }: { photos: FeedPhoto[]; from: string; start?: number; onClose: () => void }) {
  const [at, setAt] = React.useState(start);
  const n = photos.length, photo = photos[at];
  const turn = (by: 1 | -1) => setAt((i) => (i + by + n) % n);
  const touch = React.useRef<number | null>(null);
  return (
    <DialogShell size="bare" label={n > 1 ? `Photos from ${from}` : `Photo from ${from}`} onClose={onClose}>
      <figure className="air-viewer" onKeyDown={(e) => { if (n > 1 && (e.key === "ArrowRight" || e.key === "ArrowLeft")) turn(e.key === "ArrowRight" ? 1 : -1); }}
        onTouchStart={(e) => { touch.current = e.touches.length === 1 ? e.touches[0].clientX : null; }}
        onTouchEnd={(e) => {
          const moved = touch.current === null ? 0 : e.changedTouches[0].clientX - touch.current;
          if (n > 1 && Math.abs(moved) > 50) turn(moved < 0 ? 1 : -1);
        }}>
        <Img key={photo.url} src={photo.url} alt={photo.alt || `Photo ${at + 1} of ${n} from ${from}`} fallback={<p className="air-viewer-gone">This photo didn’t load.</p>} />
        {(photo.alt || n > 1) && <figcaption>{photo.alt && <span aria-hidden>{photo.alt}</span>}{n > 1 && <span role="status">{at + 1} of {n}</span>}</figcaption>}
        {n > 1 && <><IconButton label="Previous photo" lean="left" className="air-viewer-prev" onClick={() => turn(-1)}><Icon name="chevron-left" className="size-5" /></IconButton>
          <IconButton label="Next photo" lean="right" className="air-viewer-next" onClick={() => turn(1)}><Icon name="chevron-right" className="size-5" /></IconButton></>}
        <IconButton label="Close" lean="turn" className="air-viewer-x" onClick={onClose}><Icon name="x" className="size-5" /></IconButton>
      </figure>
    </DialogShell>
  );
}
