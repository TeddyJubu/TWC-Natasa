// "Your lexicon" on /account (Nataša's spec §3, §4, §6, §9): the five ★ prompts first (four answers and the cover,
// which the Directory card fills), then the rest by tab, each tab's visibility beside it, her "Currently" line, the
// three answers her card's back shows, and her profile star. One draft; Save sends only what changed. What anyone
// else reads of it is the server's to decide (lexicon.server.ts).
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { cn, SelectControl } from "@/index";
import { InlineError, Letter } from "@/app/layout/app-ui";
import { fieldClass, mainButton, ring, secondaryButton } from "@/app/layout/app-classes";
import { LineField } from "@/app/layout/LineField";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { Icon } from "@/app/layout/icons";
import type { Profile } from "@/features/members/queries";
import { ownLexiconQuery, useSaveLexicon } from "@/features/lexicon/queries";
import {
  CHOICES, LIMITS, PROMPTS, PROMPT_ORDER, REQUIRED_PROMPTS, STAR_POINTS, TABS, VISIBILITIES, VISIBILITY_LABELS,
  type AnswerValue, type Choice, type OwnLexicon, type Place, type PromptId, type StarPoint, type TabId, type Visibility,
} from "@/features/lexicon/prompts";
import { HelpMeWrite } from "@/features/lexicon-ai/HelpMeWrite";
import { isHelpPrompt } from "@/features/lexicon-ai/help";
import { helperStateQuery } from "@/features/lexicon-ai/queries";
import { errorMessage } from "./helpers";
import { filled, lexiconChanges, rebaseDraft, type Draft } from "./lexicon-draft";

const FORM = "account-lexicon";
const fid = (key: string) => `lexicon-${key}`;

/** "Everyone" reads as members while the server's switch is off. */
const seenBy = (v: Visibility) => (v === "everyone" ? "Everyone (members, for now)" : VISIBILITY_LABELS[v]);

const EMPTY_TAB: Record<Exclude<TabId, "month">, string> = {
  story: "Your My story page is empty. Add 3 and light up a point of your star.",
  business: "Your My business page is empty. Add what you do and a project or promotion to light up a point of your star.",
  looking: "Your Looking for page is empty. Say what you’re looking for and light up a point of your star.",
  favorites: "Your Favorites page is empty. Add 3 and light up a point of your star.",
  fun: "Nothing here yet. These are just for fun, whenever you like.",
  articles: "Add your Instagram or LinkedIn. The articles you publish show on this tab too.",
};
const STAR_LABELS: Record<StarPoint, string> = {
  cover: "Cover: headshot, profession, neighborhood", story: "My story: 3 answers", business: "My business: what you do, and a project or promotion",
  favorites: "Favorites: 3 answers", looking: "Looking for",
};

export function LexiconSection({ userId, profile, avatar, no }: { userId: string; profile: Profile; avatar?: string; no: number }) {
  const state = useQuery(ownLexiconQuery(userId));
  return (
    <Letter id="lexicon" no={no} rule title="Your lexicon" subtitle="Your page in the Collective’s friendship book. Only members see it, and only tabs you let them.">
      {state.data ? <LexiconForm userId={userId} saved={state.data} profile={profile} avatar={avatar} />
        : state.isError ? <InlineError message={errorMessage(state.error)} onRetry={() => void state.refetch()} />
        : <p className="text-sm text-app-muted">Loading your lexicon…</p>}
    </Letter>
  );
}

function LexiconForm({ userId, saved, profile, avatar }: { userId: string; saved: OwnLexicon; profile: Profile; avatar?: string }) {
  const [draft, setDraft] = React.useState<Draft>(saved);
  // The saved answers can change under the draft (her Looking to meet, saved from the profile, is the Lexicon's
  // Looking for): what she hasn't touched follows the new value, so Save never sends the old one back.
  const [base, setBase] = React.useState(saved);
  if (base !== saved) {
    setBase(saved);
    setDraft((d) => rebaseDraft(base, saved, d));
  }
  const [done, setDone] = React.useState(false);
  const save = useSaveLexicon(userId);
  const changes = lexiconChanges(saved, draft);
  const dirty = Object.keys(changes).length > 0;
  useUnsavedGuard(dirty, "your lexicon");
  const land = useFocusLanding();
  const savedNote = React.useRef<HTMLParagraphElement>(null);
  // Like the profile's save bar, this one is there only while there is something to say.
  const open = dirty || save.isPending || save.isError;

  const setAnswer = (id: PromptId, v: AnswerValue | undefined) => {
    setDone(false);
    setDraft((d) => ({ ...d, answers: { ...d.answers, [id]: v }, cardPrompts: v && filled(v) ? d.cardPrompts : d.cardPrompts.filter((p) => p !== id) }));
  };
  const togglePick = (id: PromptId) => {
    setDone(false);
    setDraft((d) => ({ ...d, cardPrompts: d.cardPrompts.includes(id) ? d.cardPrompts.filter((p) => p !== id) : [...d.cardPrompts, id] }));
  };
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!dirty) return;
    save.mutate(changes, { onSuccess: (next) => { land(() => savedNote.current); setDraft(next); setDone(true); } });
  }

  const helper = useQuery({ ...helperStateQuery(userId), retry: false }).data;
  const cover = { headshot: !!avatar, name: !!profile.full_name.trim(), profession: !!profile.role_title.trim(), neighborhood: !!profile.neighborhood };
  const prompt = (id: PromptId) => {
    const field = (
      <PromptField
        key={id} id={id} value={draft.answers[id]} onChange={(v) => setAnswer(id, v)}
        picked={draft.cardPrompts.includes(id)} canPick={draft.cardPrompts.length < LIMITS.cardAnswers} onPick={() => togglePick(id)}
      />
    );
    if (!helper || !isHelpPrompt(id)) return field;
    const kind = PROMPTS[id].kind as "line" | "story";
    const now = draft.answers[id];
    return (
      <div key={id} className="grid gap-1.5">
        {field}
        <HelpMeWrite prompt={id} left={helper.left} current={now && "text" in now ? now.text : ""} onUse={(text) => setAnswer(id, { kind, text })} />
      </div>
    );
  };

  return (
    <form id={FORM} noValidate onSubmit={submit} className="air-lexicon grid gap-8 pt-5">
      {/* Nothing is typed while a save is out, so the answer it brings back never drops an edit. */}
      <fieldset disabled={save.isPending} className="grid gap-8">
      <Star star={saved.star} />

      <div className="air-ask grid gap-2">
        <label htmlFor={fid("currently")} className="air-lbl">Currently</label>
        <LineField
          id={fid("currently")} value={draft.currently} maxLength={LIMITS.currently} placeholder="e.g. launching my spring collection"
          onValue={(currently) => { setDone(false); setDraft((d) => ({ ...d, currently })); }}
        />
        <p className="text-xs text-app-muted">One line on your card, in your own words. Change it whenever you like.</p>
      </div>

      <fieldset className="grid gap-4">
        <legend className="air-lbl mb-2">★ Start here: five prompts, under five minutes</legend>
        <p className="text-sm">
          <span aria-hidden="true">★ </span>Cover: {(["headshot", "name", "profession", "neighborhood"] as const).map((k, i) => (
            <span key={k}>{i > 0 && ", "}<span className={cover[k] ? undefined : "text-app-muted"}>{k}{cover[k] ? " ✓" : ""}</span></span>
          ))}
          {!Object.values(cover).every(Boolean) && <span className="text-app-muted"> · add the rest in your Directory card and portrait above</span>}
        </p>
        {REQUIRED_PROMPTS.map(prompt)}
      </fieldset>

      <div className="air-folds grid gap-8">
      {TABS.map((tab) => {
        const ids = PROMPT_ORDER.filter((id) => PROMPTS[id].tab === tab.id && !PROMPTS[id].required);
        const answered = PROMPT_ORDER.some((id) => PROMPTS[id].tab === tab.id && filled(draft.answers[id]));
        const hasSaved = ids.some((id) => filled(saved.answers[id]));
        return (
          // Each tab folds away so the page stays short; one with answers starts open.
          <details key={tab.id} open={hasSaved || undefined} className="air-fold group border-t border-ink/15 pt-5">
            <summary className={cn("flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-sm [&::-webkit-details-marker]:hidden", ring)}>
              <Icon name="chevron-down" className="size-4 -rotate-90 transition-transform group-open:rotate-0 motion-reduce:transition-none" />
              {/* A long name and who sees it share the line while they fit; on a narrow phone the second drops under the first. */}
              <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3">
                <h3 className="font-serif text-2xl">{tab.label}</h3>
                <span className="text-xs text-app-muted">{seenBy(draft.visibility[tab.id])}</span>
              </span>
            </summary>
          <fieldset className="mt-4 grid gap-4">
            <legend className="sr-only">{tab.label}</legend>
            <div className="flex flex-wrap items-end justify-end gap-3">
              <div className="air-ask grid gap-1 max-sm:w-full">
                <label htmlFor={fid(`vis-${tab.id}`)} className="air-lbl">Who sees {tab.label}</label>
                <SelectControl
                  id={fid(`vis-${tab.id}`)} value={draft.visibility[tab.id]} className={fieldClass}
                  onValueChange={(v) => { setDone(false); setDraft((d) => ({ ...d, visibility: { ...d.visibility, [tab.id]: v as Visibility } })); }}
                >
                  {VISIBILITIES.map((v) => <option key={v} value={v}>{seenBy(v)}</option>)}
                </SelectControl>
              </div>
            </div>
            {tab.id === "articles" && (
              <p className="text-sm text-app-muted">
                This covers the list of your articles on your profile and your Instagram and LinkedIn. An article you publish also has its own link and is posted to the feed.
              </p>
            )}
            {tab.id === "month"
              ? <p className="text-sm text-app-muted">The events you’re going to, from your RSVPs.</p>
              : !answered && <p className="air-empty text-sm">{EMPTY_TAB[tab.id]}</p>}
            {ids.map(prompt)}
          </fieldset>
          </details>
        );
      })}
      </div>

      </fieldset>
      {(open || done) && (
        <div className="air-savebar flex flex-wrap items-center gap-4">
          {open && <button type="submit" disabled={!dirty || save.isPending} className={mainButton}>{save.isPending ? "Saving…" : "Save lexicon"}</button>}
          {dirty && (
            <button type="button" className={secondaryButton} onClick={() => { land(() => document.querySelector<HTMLElement>(`#${FORM} details:last-of-type > summary`)); save.reset(); setDraft(saved); }}>
              Discard
            </button>
          )}
          {done && !dirty && <p ref={savedNote} role="status" tabIndex={-1} className={cn("rounded-sm text-sm", ring)}>Saved.</p>}
          {save.isError && <p role="alert" className="w-full text-sm text-danger">{errorMessage(save.error)}</p>}
        </div>
      )}
    </form>
  );
}

export function Star({ star }: { star: OwnLexicon["star"] }) {
  return (
    <div className="grid gap-2">
      <p className="air-lbl">Your profile star · {star.lit} of 5 points</p>
      <ul className="grid gap-1 text-sm">
        {STAR_POINTS.map((p) => (
          <li key={p} className={star.points[p] ? undefined : "text-app-muted"}>
            <span aria-hidden="true">{star.points[p] ? "★" : "☆"} </span>{STAR_LABELS[p]}<span className="sr-only">{star.points[p] ? ": lit" : ": not yet"}</span>
          </li>
        ))}
      </ul>
      {star.full && <p className="text-sm">A full star: it shows on your card.</p>}
    </div>
  );
}

const blank = (id: PromptId): AnswerValue => {
  switch (PROMPTS[id].kind) {
    case "place": return { kind: "place", place: "" };
    case "places": return { kind: "places", places: [{ place: "" }] };
    case "name": return { kind: "name", name: "" };
    case "title": return { kind: "title", title: "" };
    case "line": return { kind: "line", text: "" };
    case "story": return { kind: "story", text: "" };
    case "list": return { kind: "list", items: [""] };
    case "promotion": return { kind: "promotion", text: "" };
    case "choice": return { kind: "choice", choice: "coffee" };
    case "link": return { kind: "link", url: "" };
  }
};

/** One prompt's field. Without `onPick` (the welcome on /account) it offers no "Show on my card". */
export function PromptField({ id, value, onChange, picked = false, canPick = false, onPick, idPrefix = "lexicon" }: {
  id: PromptId; value: AnswerValue | undefined; onChange: (v: AnswerValue | undefined) => void;
  picked?: boolean; canPick?: boolean; onPick?: () => void; idPrefix?: string;
}) {
  const fid = (key: string) => `${idPrefix}-${key}`;
  const p = PROMPTS[id];
  const v = value ?? blank(id);
  const label = `${p.required ? "★ " : ""}${p.label}`;
  const input = (key: string, text: string, set: (s: string) => void, opts: { max?: number; placeholder?: string; label?: string; type?: string } = {}) => {
    const field = { id: fid(key), value: text, maxLength: opts.max ?? LIMITS.short, placeholder: opts.placeholder, "aria-label": opts.label };
    // Words wrap onto the next line instead of being cut; a link and a date stay one line.
    return opts.type
      ? <input {...field} type={opts.type} className={fieldClass} onChange={(e) => set(e.currentTarget.value)} />
      : <LineField {...field} onValue={set} />;
  };
  let body: React.ReactNode;
  switch (v.kind) {
    case "place":
      body = <div className="grid gap-2 sm:grid-cols-2">
        {input(id, v.place, (s) => onChange({ ...v, place: s }), { placeholder: p.placeholder ?? "City or place" })}
        {input(`${id}-country`, v.country ?? "", (s) => onChange({ ...v, country: s }), { placeholder: "Country (optional)", label: `${p.label}: country` })}
      </div>;
      break;
    case "places": {
      const set = (places: Place[]) => onChange({ kind: "places", places });
      body = <div className="grid gap-2">
        {v.places.map((pl, i) => (
          <div key={i} className="grid gap-2 sm:grid-cols-2">
            {input(i === 0 ? id : `${id}-${i}`, pl.place, (s) => set(v.places.map((x, j) => (j === i ? { ...x, place: s } : x))), { placeholder: "City or place", label: i ? `${p.label}: place ${i + 1}` : undefined })}
            {input(`${id}-${i}-country`, pl.country ?? "", (s) => set(v.places.map((x, j) => (j === i ? { ...x, country: s } : x))), { placeholder: "Country (optional)", label: `${p.label}: country ${i + 1}` })}
          </div>
        ))}
        {v.places.length < LIMITS.places && <button type="button" className={cn("air-link justify-self-start", ring)} onClick={() => set([...v.places, { place: "" }])}>Add another place</button>}
      </div>;
      break;
    }
    case "name": body = input(id, v.name, (s) => onChange({ ...v, name: s }), { placeholder: p.placeholder }); break;
    case "title":
      body = <div className="grid gap-2 sm:grid-cols-2">
        {input(id, v.title, (s) => onChange({ ...v, title: s }), { max: LIMITS.line, placeholder: "Title" })}
        {input(`${id}-by`, v.by ?? "", (s) => onChange({ ...v, by: s }), { placeholder: "By (optional)", label: `${p.label}: by` })}
      </div>;
      break;
    case "line": body = input(id, v.text, (s) => onChange({ ...v, text: s }), { max: LIMITS.line }); break;
    case "story":
      body = <>
        <textarea id={fid(id)} value={v.text} maxLength={LIMITS.story} rows={4} aria-describedby={fid(`${id}-count`)} className={fieldClass} onChange={(e) => onChange({ ...v, text: e.currentTarget.value })} />
        <p id={fid(`${id}-count`)} className="mt-1 text-right text-xs text-app-muted tabular-nums">{v.text.length} of {LIMITS.story} characters</p>
      </>;
      break;
    case "list": {
      const set = (items: string[]) => onChange({ kind: "list", items });
      body = <div className="grid gap-2">
        {v.items.map((item, i) => <React.Fragment key={i}>{input(i === 0 ? id : `${id}-${i}`, item, (s) => set(v.items.map((x, j) => (j === i ? s : x))), { max: LIMITS.item, label: i ? `${p.label}: ${i + 1}` : undefined })}</React.Fragment>)}
        {v.items.length < LIMITS.items && <button type="button" className={cn("air-link justify-self-start", ring)} onClick={() => set([...v.items, ""])}>Add another</button>}
      </div>;
      break;
    }
    case "promotion":
      body = <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        {input(id, v.text, (s) => onChange({ ...v, text: s }), { max: LIMITS.line })}
        {input(`${id}-ends`, v.ends ?? "", (s) => onChange({ ...v, ends: s || undefined }), { type: "date", label: `${p.label}: ends` })}
      </div>;
      break;
    case "link":
      body = input(id, v.url, (s) => onChange({ kind: "link", url: s }), { max: LIMITS.url, placeholder: p.placeholder, type: "url" });
      break;
    case "choice":
      body = <div role="radiogroup" aria-labelledby={fid(`${id}-label`)} className="flex flex-wrap gap-4 text-sm max-sm:gap-x-3 max-sm:gap-y-0">
        {(Object.keys(CHOICES) as Choice[]).map((c) => (
          <label key={c} className="air-pick flex items-center gap-2">
            <input type="radio" className="air-tick" name={fid(id)} checked={value?.kind === "choice" && value.choice === c} onChange={() => onChange({ kind: "choice", choice: c })} />{CHOICES[c]}
          </label>
        ))}
        {value && <button type="button" className={cn("max-sm:justify-start", "air-link min-w-11 justify-center", ring)} onClick={() => onChange(undefined)}>Clear</button>}
      </div>;
      break;
  }
  const answered = filled(value);
  return (
    <div className="air-ask grid gap-1.5">
      {v.kind === "choice"
        ? <span id={fid(`${id}-label`)} className="air-lbl">{label}</span>
        : <label htmlFor={fid(id)} className="air-lbl">{label}</label>}
      {body}
      {onPick && (answered || picked) && id !== "looking_for" && v.kind !== "link" && (
        <label className="air-pick flex items-center gap-2 text-xs text-app-muted">
          <input type="checkbox" className="air-tick" checked={picked} disabled={!picked && !canPick} onChange={onPick} />
          Show on my card{!picked && !canPick ? ` (up to ${LIMITS.cardAnswers})` : ""}
        </label>
      )}
    </div>
  );
}
