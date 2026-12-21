// The panel beside her profile star: one point at a time, what it asks, and the next answer it needs. An answer given
// here is saved as it is sent, through the same saves the Directory card and the Lexicon use, so the cards further down
// show it at once. Everything is also in those cards: this is the short way in.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { Button, Field, FileButton, FormAlert, Icon, LineField, OpenRow, Select, TextAnchor, TextButton } from "@/ui";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import type { Neighborhood } from "@/features/neighborhoods/queries";
import { pickerNames } from "@/features/neighborhoods/options";
import type { Profile } from "@/features/members/queries";
import { useSaveProfile, useUploadAvatar, type ProfilePatch } from "@/features/members/mutations";
import { NAME_MAX } from "@/features/members/profile-name";
import { HelpMeWrite } from "@/features/lexicon-ai/HelpMeWrite";
import { isHelpPrompt } from "@/features/lexicon-ai/help";
import { helperStateQuery } from "@/features/lexicon-ai/queries";
import { useSaveLexicon } from "@/features/lexicon/queries";
import { PROMPTS, answerText, type AnswerValue, type LexiconPatch, type OwnLexicon, type PromptId, type StarPoint, type TabId, type Visibility } from "@/features/lexicon/prompts";
import { NeighborhoodFinder } from "./NeighborhoodFinder";
import { PromptField } from "./PromptField";
import { offered, seenBy } from "./lexicon-words";
import { filled } from "./lexicon-draft";
import { errorMessage } from "./helpers";
import { POINT_ABOUT, POINT_LABEL, coverOf, leftLine, nextPoint, pointNumber, progressOf, type CoverPart, type PointProgress } from "./star-points";

const titleId = (panel: string) => `${panel}-title`;
/** The answer's own field, where focus goes as one question gives way to the next. */
const fieldOf = (panel: string, ask: CoverPart | PromptId | undefined) => (ask ? document.getElementById(`${panel}-${ask}`) : null);

/** What she has typed here and not saved yet, kept while she looks at another question or point. */
type Typed = { cover: Partial<Record<CoverPart, string>>; answers: Partial<Record<PromptId, AnswerValue>> };
/** What is being saved from here, told as it is sent: it is newer than an edit of the same thing waiting further down. */
export type Given = { profile?: ProfilePatch; lexicon?: LexiconPatch };

export function PointPanel({ id, userId, profile, avatar, saved, point, onPoint, onGive, hoodList, adminOnly = false }: {
  id: string; userId: string; profile: Profile; avatar?: string; saved: OwnLexicon; point: StarPoint; onPoint: (point: StarPoint) => void; onGive?: (given: Given) => void; hoodList: Neighborhood[];
  /** An admin with no membership: nobody opens her page, so nothing here says who sees it. */
  adminOnly?: boolean;
}) {
  const land = useFocusLanding();
  const progress = progressOf(point, saved, coverOf(profile, avatar));
  const next = nextPoint(point);
  const [typed, setTyped] = React.useState<Typed>({ cover: {}, answers: {} });
  // Once something is answered, here or in the cards, what was typed for it is done with.
  const has = coverOf(profile, avatar);
  const cover = Object.entries(typed.cover).filter(([part]) => !has[part as CoverPart]);
  const answers = Object.entries(typed.answers).filter(([prompt]) => !filled(saved.answers[prompt as PromptId]));
  if (cover.length < Object.keys(typed.cover).length || answers.length < Object.keys(typed.answers).length) {
    setTyped({ cover: Object.fromEntries(cover), answers: Object.fromEntries(answers) });
  }
  useUnsavedGuard(cover.some(([, text]) => text.trim() !== "") || answers.some(([, v]) => filled(v)), "your answer");
  const go = (to: StarPoint) => { land(() => document.getElementById(titleId(id))); onPoint(to); };
  return (
    <section id={id} aria-labelledby={titleId(id)} className="me-panel">
      <header className="me-panel__head">
        <p className="me-mono me-panel__no">{pointNumber(point)} of 05</p>
        {!adminOnly && (point === "cover"
          ? <span className="me-seen">{profile.status === "approved" && profile.directory_visible ? "All members" : "Only you, for now"}</span>
          : <SeenBy userId={userId} saved={saved} tab={point} onGive={onGive} />)}
      </header>
      <h3 id={titleId(id)} tabIndex={-1}>{POINT_LABEL[point]}</h3>
      <p role="status" className="me-panel__left">{leftLine(progress)}</p>
      <ul className="me-checks">
        {progress.needs.map((n) => (
          <li key={n.key} data-done={n.done || undefined}>
            <Mark done={n.done} /><span>{n.label}</span>
            <span className="me-checks__val">{n.done ? valueOf(n.part, n.prompt, profile, saved) : "Missing"}</span>
          </li>
        ))}
      </ul>
      <Ask key={`ask-${point}`} panel={id} userId={userId} profile={profile} point={point} progress={progress} hoodList={hoodList} typed={typed} onType={setTyped} onGive={onGive} onNext={() => go(next)} />
      {/* New with each point, so the pressed row goes and her focus lands on the new title. */}
      <div key={`next-${point}`} className="me-next">
        <p className="me-mono">Next · {pointNumber(next)}</p>
        <OpenRow title={POINT_LABEL[next]} note={POINT_ABOUT[next]} onClick={() => go(next)} />
      </div>
    </section>
  );
}

/** A filled ink disc with a check, or an empty ring. */
export const Mark = ({ done }: { done: boolean }) => <span className="me-mark" data-done={done || undefined}>{done && <Icon name="check" />}<span className="sr-only">{done ? "Done: " : "Not yet: "}</span></span>;

function valueOf(part: CoverPart | undefined, prompt: PromptId | undefined, profile: Profile, saved: OwnLexicon) {
  if (part) return { headshot: "Added", name: profile.full_name, neighborhood: profile.neighborhood, profession: profile.role_title }[part];
  const v = prompt && saved.answers[prompt];
  return v ? answerText(v) : "Added";
}

/** Who reads this page of hers: chosen here, kept at once. */
function SeenBy({ userId, saved, tab, onGive }: { userId: string; saved: OwnLexicon; tab: TabId; onGive?: (given: Given) => void }) {
  const save = useSaveLexicon(userId);
  const now = save.isPending ? save.variables.visibility?.[tab] ?? saved.visibility[tab] : saved.visibility[tab];
  return (
    <>
      <Select
        key={tab} className="me-seen" aria-label={`Who sees ${POINT_LABEL[tab as StarPoint]}, from this panel`} value={now} disabled={save.isPending}
        onValueChange={(v) => { const lexicon = { visibility: { [tab]: v as Visibility } }; onGive?.({ lexicon }); save.mutate(lexicon); }}
      >
        {offered(saved.visibility[tab], now).map((v) => <option key={v} value={v}>{seenBy(v)}</option>)}
      </Select>
      {save.isError && <FormAlert className="me-panel__err">{errorMessage(save.error)}</FormAlert>}
    </>
  );
}

/** The one question now. `skipped` moves on through the point's open ones; past the last, "Skip for now" goes to the next point. */
function Ask({ panel, userId, profile, point, progress, hoodList, typed, onType, onGive, onNext }: {
  panel: string; userId: string; profile: Profile; point: StarPoint; progress: PointProgress; hoodList: Neighborhood[];
  typed: Typed; onType: React.Dispatch<React.SetStateAction<Typed>>; onGive?: (given: Given) => void; onNext: () => void;
}) {
  // Its own landing: a skip draws only this again, not the panel around it.
  const land = useFocusLanding();
  const [skipped, setSkipped] = React.useState<readonly string[]>([]);
  const missing = progress.needs.filter((n) => n.part && !n.done).map((n) => n.part!);
  const open: readonly (CoverPart | PromptId)[] = point === "cover" ? missing : progress.open;
  const left = open.filter((k) => !skipped.includes(k));
  const ask = left[0];
  const title = () => document.getElementById(titleId(panel));
  const skip = () => {
    if (left.length < 2) return onNext();
    const then = left[1];
    land(() => fieldOf(panel, then) ?? title());
    setSkipped([...skipped, ask!]);
  };
  // As it is sent, since the question is gone by the time its save has finished: once it has, focus goes to the next
  // thing this point asks, or its title when nothing is left to ask. A refused one stays, and so does she.
  const sending = () => land(() => fieldOf(panel, left[1]) ?? title());
  // What the button says: the last one lights the point.
  const lights = !progress.lit && progress.of - progress.done === 1 && progress.needs.some((n) => !n.done && (n.part === ask || n.prompt === ask || (n.key === "second" && ask === "promotion") || point === "story" || point === "favorites"));
  const verb = lights ? "Light this point" : progress.lit ? "Save answer" : "Save and continue";
  if (!ask) {
    return (
      <p className="me-panel__all">
        {point === "cover" ? <>Change any of it on your <TextAnchor look="tool" href="#directory-card">Directory card</TextAnchor>.</>
          : open.length ? <TextButton look="tool" onClick={() => { land(() => fieldOf(panel, open[0]) ?? title()); setSkipped([]); }}>Go back over what you skipped</TextButton>
          : <>Every question is answered. Change them in <TextAnchor look="tool" href="#lexicon">your lexicon</TextAnchor>.</>}
      </p>
    );
  }
  const shared = { panel, verb, onSkip: skip, onSend: (given?: Given) => { sending(); if (given) onGive?.(given); } };
  return point === "cover"
    ? <CoverAsk key={ask} userId={userId} profile={profile} part={ask as CoverPart} hoodList={hoodList} value={typed.cover[ask as CoverPart] ?? ""}
        onValue={(text) => onType((t) => ({ ...t, cover: { ...t.cover, [ask]: text } }))} {...shared} />
    : <PromptAsk key={ask} userId={userId} prompt={ask as PromptId} value={typed.answers[ask as PromptId]}
        onValue={(v) => onType((t) => ({ ...t, answers: { ...t.answers, [ask]: v } }))} {...shared} />;
}

type AskProps = { /** Its id starts its fields' ids. */ panel: string; verb: string; onSkip: () => void; onSend: (given?: Given) => void };

const Acts = ({ verb, busy, ready, onSkip, children }: { verb: string; busy: boolean; ready: boolean; onSkip: () => void; children?: React.ReactNode }) => (
  <div className="me-panel__acts">
    {children ?? <Button type="submit" size="compact" disabled={!ready} busy={busy} busyLabel="Saving…">{verb}</Button>}
    <TextButton look="tool" disabled={busy} onClick={onSkip}>Skip for now</TextButton>
  </div>
);

function PromptAsk({ userId, prompt, value, onValue, panel, verb, onSkip, onSend }: AskProps & {
  userId: string; prompt: PromptId; value: AnswerValue | undefined; onValue: (value: AnswerValue | undefined) => void;
}) {
  const save = useSaveLexicon(userId);
  const helper = useQuery({ ...helperStateQuery(userId), retry: false }).data;
  const ready = filled(value);
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready || save.isPending) return;
    const lexicon: LexiconPatch = { answers: { [prompt]: value } };
    onSend({ lexicon });
    save.mutate(lexicon);
  }
  return (
    <form noValidate onSubmit={submit} className="me-ask">
      <fieldset disabled={save.isPending}>
        <PromptField id={prompt} value={value} onChange={onValue} idPrefix={panel} star={false} />
        {helper && isHelpPrompt(prompt) && (
          <HelpMeWrite prompt={prompt} left={helper.left} current={value && "text" in value ? value.text : ""} onUse={(text) => onValue({ kind: PROMPTS[prompt].kind as "line" | "story", text })} />
        )}
      </fieldset>
      {save.isError && <FormAlert>{errorMessage(save.error)}</FormAlert>}
      <Acts verb={verb} busy={save.isPending} ready={ready} onSkip={onSkip} />
    </form>
  );
}

/** The cover's plain one-line questions; the neighborhood is found from what she types (NeighborhoodFinder), not asked as a line. */
const COVER_ASK: Record<Exclude<CoverPart, "headshot" | "neighborhood">, { label: string; hint: string; placeholder?: string }> = {
  name: { label: "Your name", hint: "As neighbors will read it in the directory." },
  profession: { label: "Your profession, in one line", hint: "Shows under your name in the directory.", placeholder: "e.g. Florist for weddings and small restaurants" },
};

function CoverAsk({ userId, profile, part, hoodList, value, onValue, panel, verb, onSkip, onSend }: AskProps & {
  userId: string; profile: Profile; part: CoverPart; hoodList: Neighborhood[]; value: string; onValue: (value: string) => void;
}) {
  const save = useSaveProfile(userId);
  const upload = useUploadAvatar(userId);
  const ready = value.trim() !== "";
  if (part === "headshot") {
    return (
      <div className="me-ask">
        <div>
          <p className="air-lbl">Your headshot</p>
          <p className="me-ask__hint">JPG, PNG or WebP, up to 5 MB. Members see your initials until you add one.</p>
        </div>
        {upload.isError && <FormAlert>{errorMessage(upload.error)}</FormAlert>}
        <Acts verb={verb} busy={upload.isPending} ready onSkip={onSkip}>
          <FileButton id={`${panel}-headshot`} variant="primary" icon="camera" label="Add a headshot" accept="image/jpeg,image/png,image/webp" busy={upload.isPending} busyLabel="Uploading…"
            onFiles={([file]) => { onSend(); upload.mutate(file!); }} />
        </Acts>
      </div>
    );
  }
  const line = part === "neighborhood" ? null : COVER_ASK[part];
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready || save.isPending) return;
    const v = value.trim();
    const patch: ProfilePatch = part === "name" ? { full_name: v } : part === "neighborhood" ? { neighborhood: v } : { role_title: v };
    onSend({ profile: patch });
    save.mutate(patch);
  }
  return (
    <form noValidate onSubmit={submit} className="me-ask">
      <fieldset disabled={save.isPending}>
        {line ? (
          <Field id={`${panel}-${part}`} label={line.label} hint={line.hint}>
            <LineField value={value} maxLength={part === "name" ? NAME_MAX : 80} placeholder={line.placeholder} onValue={onValue} />
          </Field>
        ) : <NeighborhoodFinder id={`${panel}-${part}`} value={value} onValue={onValue} names={pickerNames(hoodList, profile.neighborhood ?? [])} />}
      </fieldset>
      {save.isError && <FormAlert>{errorMessage(save.error)}</FormAlert>}
      <Acts verb={verb} busy={save.isPending} ready={ready} onSkip={onSkip} />
    </form>
  );
}

/** Progress dots: one per question, a bar after as many as light the point. */
export function Dots({ total, needed, done }: { total: number; needed: number; done: number }) {
  return (
    <span aria-hidden className="me-dots">
      {Array.from({ length: total }, (_, i) => <React.Fragment key={i}>{i === needed && i > 0 && <i />}<span className={cn(i < done && "is-on")} /></React.Fragment>)}
    </span>
  );
}
