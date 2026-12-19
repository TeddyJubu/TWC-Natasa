// "Your lexicon" on /account (Nataša's spec §3, §4, §6, §9): the five ★ prompts first (four answers and the cover,
// which the Directory card fills), then the rest by tab, each tab's visibility beside it, her "Currently" line, the
// three answers her card's back shows, and her profile star. One draft; Save sends only what changed. What anyone
// else reads of it is the server's to decide (lexicon.server.ts).
import * as React from "react";
import { flushSync } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Button, Checkbox, Counter, Disclosure, Empty, Input, LineField, QueryGate, Radio, SaveBar, Section, Select, Textarea, TextButton } from "@/ui";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { useFocusLanding } from "@/app/layout/focus-landing";
import type { Profile } from "@/features/members/queries";
import { ownLexiconQuery, useSaveLexicon } from "@/features/lexicon/queries";
import {
  CHOICES, LIMITS, PROMPTS, PROMPT_ORDER, REQUIRED_PROMPTS, STAR_POINTS, TABS, VISIBILITIES, VISIBILITY_LABELS,
  type AnswerValue, type Choice, type LexiconPatch, type OwnLexicon, type Place, type PromptId, type StarPoint, type TabId, type Visibility,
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
/**
 * What "Who sees" offers (ACC-15, owner's decision, 2026-12-16: "hide Everyone"): while public profiles are off,
 * "Everyone" reaches the same people as "All members", so it is offered only to a tab that already holds it (saved, or
 * picked since), still under its own name. A stored "everyone" is never shown as something else or rewritten: once the
 * public switch exists it means more than members, and she should see that her tab says so.
 */
const offered = (saved: Visibility, draft: Visibility) =>
  VISIBILITIES.filter((v) => v !== "everyone" || saved === "everyone" || draft === "everyone");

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

/**
 * Where focus lands when Save or Discard takes the bar's buttons away (ACC-07): the first control she changed, in the
 * page's order, that can take focus (not in a folded tab), else the lexicon's heading; never the page's body, and never
 * a field a long way from where she was typing. A changed answer lands on its prompt's first control (an answer is one
 * value, title and author together); a changed "Show on my card" on its box, else (gone with its answer) on the answer.
 */
function changedFieldLanding(changes: LexiconPatch, picks: PromptId[]): () => HTMLElement | null {
  const groups: string[][] = [
    ...(changes.currently === undefined ? [] : [[fid("currently")]]),
    ...Object.keys(changes.answers ?? {}).map((id) => [fid(id)]),
    ...picks.map((id) => [fid(`${id}-pick`), fid(id)]),
    ...Object.keys(changes.visibility ?? {}).map((t) => [fid(`vis-${t}`)]),
  ];
  return () => {
    const form = document.getElementById(FORM);
    const usable = (el: HTMLElement | null | undefined) => !!el && !el.closest("details:not([open])") && !(el as HTMLInputElement).disabled;
    const found = groups
      .map((ids) => ids.map((id) => form?.querySelector<HTMLElement>(`#${id}, [name="${id}"]`)).find(usable))
      .filter((el): el is HTMLElement => !!el)
      .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    if (found[0]) return found[0];
    const heading = document.querySelector<HTMLElement>("#lexicon h2");
    if (heading && !heading.hasAttribute("tabindex")) heading.tabIndex = -1;
    return heading;
  };
}

/** `adminOnly`: an admin with no membership, whose page nobody can open, so nothing here says who sees a tab or what shows on a card. */
export function LexiconSection({ userId, profile, avatar, adminOnly = false }: { userId: string; profile: Profile; avatar?: string; adminOnly?: boolean }) {
  const state = useQuery(ownLexiconQuery(userId));
  return (
    <Section id="lexicon" rule title="Your lexicon" subtitle={adminOnly ? "Your answers for the Collective’s friendship book. This account has no page in it, so members don’t see them." : "Your page in the Collective’s friendship book. Only members see it, and only tabs you let them."}>
      <QueryGate query={state} what="your lexicon" problem={state.isError ? errorMessage(state.error) : undefined}>
        {(saved) => <LexiconForm userId={userId} saved={saved} profile={profile} avatar={avatar} adminOnly={adminOnly} />}
      </QueryGate>
    </Section>
  );
}

function LexiconForm({ userId, saved, profile, avatar, adminOnly }: { userId: string; saved: OwnLexicon; profile: Profile; avatar?: string; adminOnly: boolean }) {
  const [draft, setDraft] = React.useState<Draft>(saved);
  // The saved answers can change under the draft (her Looking to meet, saved from the profile, is the Lexicon's
  // Looking for): what she hasn't touched follows the new value, so Save never sends the old one back.
  const [base, setBase] = React.useState(saved);
  if (base !== saved) {
    setBase(saved);
    setDraft((d) => rebaseDraft(base, saved, d));
  }
  // "Saved." stays up for a moment after a save, then the bar leaves.
  const [done, setDoneState] = React.useState(false);
  const doneFlash = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => { if (doneFlash.current) clearTimeout(doneFlash.current); }, []);
  const setDone = (on: boolean) => {
    if (doneFlash.current) clearTimeout(doneFlash.current);
    setDoneState(on);
    if (on) doneFlash.current = setTimeout(() => setDoneState(false), 2500);
  };
  const save = useSaveLexicon(userId);
  const changes = lexiconChanges(saved, draft);
  const dirty = Object.keys(changes).length > 0;
  useUnsavedGuard(dirty, "your lexicon");
  const land = useFocusLanding();
  // Like the profile's save bar, this one floats at the window's foot only while there is something to say (ACC-06).
  const open = dirty || save.isPending || save.isError;
  const landing = () => changedFieldLanding(changes, [
    ...draft.cardPrompts.filter((p) => !saved.cardPrompts.includes(p)), ...saved.cardPrompts.filter((p) => !draft.cardPrompts.includes(p)),
  ]);

  const setAnswer = (id: PromptId, v: AnswerValue | undefined) => {
    setDone(false);
    setDraft((d) => ({ ...d, answers: { ...d.answers, [id]: v }, cardPrompts: v && filled(v) ? d.cardPrompts : d.cardPrompts.filter((p) => p !== id) }));
  };
  const togglePick = (id: PromptId) => {
    setDone(false);
    setDraft((d) => ({ ...d, cardPrompts: d.cardPrompts.includes(id) ? d.cardPrompts.filter((p) => p !== id) : [...d.cardPrompts, id] }));
  };
  // The saved answers are drawn back first, so where focus lands is picked from the page as it will be: a box the reset
  // turns off (three picks again) is never chosen, even when the click left focus on the body (Safari).
  function discard() {
    const after = landing();
    flushSync(() => { save.reset(); setDraft(saved); });
    land(after);
  }
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!dirty) return;
    const after = landing();
    save.mutate(changes, { onSuccess: (next) => { land(after); setDraft(next); setDone(true); } });
  }

  const helper = useQuery({ ...helperStateQuery(userId), retry: false }).data;
  const cover = { headshot: !!avatar, name: !!profile.full_name.trim(), profession: !!profile.role_title.trim(), neighborhood: !!profile.neighborhood };
  const prompt = (id: PromptId) => {
    const field = (
      <PromptField
        key={id} id={id} value={draft.answers[id]} onChange={(v) => setAnswer(id, v)}
        picked={draft.cardPrompts.includes(id)} canPick={draft.cardPrompts.length < LIMITS.cardAnswers} onPick={adminOnly ? undefined : () => togglePick(id)}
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
      <Star star={saved.star} adminOnly={adminOnly} />

      <div className="air-ask grid gap-2">
        <label htmlFor={fid("currently")} className="air-lbl">Currently</label>
        <LineField
          id={fid("currently")} value={draft.currently} maxLength={LIMITS.currently} placeholder="e.g. launching my spring collection"
          onValue={(currently) => { setDone(false); setDraft((d) => ({ ...d, currently })); }}
        />
        <p className="text-xs text-app-muted">{adminOnly ? "One line" : "One line on your card"}, in your own words. Change it whenever you like.</p>
      </div>

      <fieldset className="grid gap-4">
        <legend className="air-lbl mb-2">★ Start here: five prompts, under five minutes</legend>
        <p className="text-sm">
          <span aria-hidden="true">★ </span>Cover: {(["headshot", "name", "profession", "neighborhood"] as const).map((k, i) => (
            <span key={k}>{i > 0 && ", "}<span className={cover[k] ? undefined : "text-app-muted"}>{k}{cover[k] ? " ✓" : ""}</span></span>
          ))}
          {!Object.values(cover).every(Boolean) && <span className="text-app-muted"> · add the rest in {adminOnly ? "Your details" : "your Directory card"} and portrait above</span>}
        </p>
        {REQUIRED_PROMPTS.map(prompt)}
      </fieldset>

      <div className="air-folds grid gap-8">
      {/* This month holds only who sees it, so without a page there is nothing in it to set. */}
      {TABS.filter((tab) => !adminOnly || tab.id !== "month").map((tab) => {
        const ids = PROMPT_ORDER.filter((id) => PROMPTS[id].tab === tab.id && !PROMPTS[id].required);
        const answered = PROMPT_ORDER.some((id) => PROMPTS[id].tab === tab.id && filled(draft.answers[id]));
        const hasSaved = ids.some((id) => filled(saved.answers[id]));
        return (
          // Each tab folds away so the page stays short; one with answers starts open.
          // A long name and who sees it share the line while they fit; on a narrow phone the second drops under the first.
          <Disclosure
            key={tab.id} look="fold" open={hasSaved || undefined} className="air-fold border-t border-ink/15 pt-5"
            label={tab.label} headingClassName="font-serif text-2xl"
            aside={!adminOnly && <span className="text-xs text-app-muted">{seenBy(draft.visibility[tab.id])}</span>}
          >
          <fieldset className="mt-4 grid gap-4">
            <legend className="sr-only">{tab.label}</legend>
            {!adminOnly && <div className="flex flex-wrap items-end justify-end gap-3">
              <div className="air-ask grid gap-1 max-sm:w-full">
                <label htmlFor={fid(`vis-${tab.id}`)} className="air-lbl">Who sees {tab.label}</label>
                <Select
                  id={fid(`vis-${tab.id}`)} value={draft.visibility[tab.id]}
                  onValueChange={(v) => { setDone(false); setDraft((d) => ({ ...d, visibility: { ...d.visibility, [tab.id]: v as Visibility } })); }}
                >
                  {offered(saved.visibility[tab.id], draft.visibility[tab.id]).map((v) => <option key={v} value={v}>{seenBy(v)}</option>)}
                </Select>
              </div>
            </div>}
            {tab.id === "articles" && !adminOnly && (
              <p className="text-sm text-app-muted">
                This covers the list of your articles on your profile and your Instagram and LinkedIn. An article you publish also has its own link and is posted to the feed.
              </p>
            )}
            {tab.id === "month"
              ? <p className="text-sm text-app-muted">The events you’re going to, from your RSVPs.</p>
              : !answered && !adminOnly && <Empty icon={null}>{EMPTY_TAB[tab.id]}</Empty>}
            {ids.map(prompt)}
          </fieldset>
          </Disclosure>
        );
      })}
      </div>

      </fieldset>
      <SaveBar
        place="float" error={save.isError && errorMessage(save.error)}
        state={save.isPending ? "saving" : save.isError ? "failed" : dirty ? "dirty" : done ? "saved" : "rest"}
        status={save.isPending ? "Saving…" : dirty ? "Unsaved lexicon changes" : done ? "Saved." : ""}
      >
        {dirty && (
          <Button variant="outline" size="compact" onClick={discard}>
            Discard<span className="sr-only"> lexicon changes</span>
          </Button>
        )}
        {open && <Button type="submit" disabled={!dirty} busy={save.isPending} busyLabel="Saving…">Save lexicon</Button>}
      </SaveBar>
    </form>
  );
}

export function Star({ star, adminOnly = false }: { star: OwnLexicon["star"]; adminOnly?: boolean }) {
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
      {star.full && !adminOnly && <p className="text-sm">A full star: it shows on your card.</p>}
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
      ? <Input {...field} type={opts.type} onChange={(e) => set(e.currentTarget.value)} />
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
        {v.places.length < LIMITS.places && <TextButton look="tool" className="justify-self-start" onClick={() => set([...v.places, { place: "" }])}>Add another place</TextButton>}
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
        <Textarea id={fid(id)} value={v.text} maxLength={LIMITS.story} rows={4} aria-describedby={fid(`${id}-count`)} onChange={(e) => onChange({ ...v, text: e.currentTarget.value })} />
        <Counter id={fid(`${id}-count`)} count={v.text.length} max={LIMITS.story} className="justify-self-end" />
      </>;
      break;
    case "list": {
      const set = (items: string[]) => onChange({ kind: "list", items });
      body = <div className="grid gap-2">
        {v.items.map((item, i) => <React.Fragment key={i}>{input(i === 0 ? id : `${id}-${i}`, item, (s) => set(v.items.map((x, j) => (j === i ? s : x))), { max: LIMITS.item, label: i ? `${p.label}: ${i + 1}` : undefined })}</React.Fragment>)}
        {v.items.length < LIMITS.items && <TextButton look="tool" className="justify-self-start" onClick={() => set([...v.items, ""])}>Add another</TextButton>}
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
          <Radio key={c} compact name={fid(id)} label={CHOICES[c]} checked={value?.kind === "choice" && value.choice === c} onChange={() => onChange({ kind: "choice", choice: c })} />
        ))}
        {value && <TextButton look="tool" className="min-w-11 justify-center max-sm:justify-start" onClick={() => onChange(undefined)}>Clear</TextButton>}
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
        <Checkbox compact checked={picked} id={fid(`${id}-pick`)} disabled={!picked && !canPick} onChange={onPick} label={`Show on my card${!picked && !canPick ? ` (up to ${LIMITS.cardAnswers})` : ""}`} />
      )}
    </div>
  );
}
