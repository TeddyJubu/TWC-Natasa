// The Lexicon editor's draft on /account (LexiconSection.tsx): what counts as an answer, and what Save sends.
import { PROMPT_ORDER, TABS, type AnswerValue, type LexiconPatch, type OwnLexicon } from "@/features/lexicon/prompts";

export type Draft = Pick<OwnLexicon, "answers" | "visibility" | "cardPrompts" | "currently">;

/** What she has written: a value with no words in it counts as no answer. */
export function filled(v: AnswerValue | undefined): boolean {
  if (!v) return false;
  switch (v.kind) {
    case "place": return !!(v.place.trim() || v.country?.trim());
    case "places": return v.places.some((p) => p.place.trim() || p.country?.trim());
    case "name": return !!v.name.trim();
    case "title": return !!v.title.trim();
    case "line": case "story": case "promotion": return !!v.text.trim();
    case "list": return v.items.some((i) => i.trim());
    case "choice": return true;
    case "link": return !!v.url.trim();
  }
}

/** Exactly what Save sends: each changed answer (null when cleared), each changed tab, the picks and the line. */
export function lexiconChanges(saved: Draft, draft: Draft): LexiconPatch {
  const patch: LexiconPatch = {};
  const answers: NonNullable<LexiconPatch["answers"]> = {};
  for (const id of PROMPT_ORDER) {
    const next = filled(draft.answers[id]) ? draft.answers[id] : undefined;
    if (JSON.stringify(next) !== JSON.stringify(saved.answers[id])) answers[id] = next ?? null;
  }
  if (Object.keys(answers).length) patch.answers = answers;
  const visibility: NonNullable<LexiconPatch["visibility"]> = {};
  for (const t of TABS) if (draft.visibility[t.id] !== saved.visibility[t.id]) visibility[t.id] = draft.visibility[t.id];
  if (Object.keys(visibility).length) patch.visibility = visibility;
  if (JSON.stringify(draft.cardPrompts) !== JSON.stringify(saved.cardPrompts)) patch.cardPrompts = draft.cardPrompts;
  if (draft.currently.trim() !== saved.currently) patch.currently = draft.currently.trim();
  return patch;
}


const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const words = (v: AnswerValue | undefined) => (filled(v) ? v : undefined);

/**
 * The draft on top of newly saved data: each field she hasn't changed from the old saved value takes the new one, a field
 * opened and left empty included. `given` is what she has just answered beside her star: it is her latest word, so it
 * replaces an older edit of the same thing still waiting here.
 */
export function rebaseDraft(oldSaved: Draft, newSaved: Draft, draft: Draft, given: LexiconPatch = {}): Draft {
  const answers: Draft["answers"] = {};
  for (const id of PROMPT_ORDER) {
    const moved = !same(oldSaved.answers[id], newSaved.answers[id]);
    const value = moved && (given.answers?.[id] || same(words(draft.answers[id]), oldSaved.answers[id])) ? newSaved.answers[id] : draft.answers[id];
    if (value !== undefined) answers[id] = value;
  }
  const visibility = { ...draft.visibility };
  for (const t of TABS) if (given.visibility?.[t.id] || draft.visibility[t.id] === oldSaved.visibility[t.id]) visibility[t.id] = newSaved.visibility[t.id];
  return {
    answers, visibility,
    cardPrompts: same(draft.cardPrompts, oldSaved.cardPrompts) ? newSaved.cardPrompts : draft.cardPrompts,
    currently: draft.currently === oldSaved.currently ? newSaved.currently : draft.currently,
  };
}
