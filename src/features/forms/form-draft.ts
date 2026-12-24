// Draft helpers for the admin question editor (questions → checkQuestions shape). Keys and choice values are made
// here, once, and never change afterwards: stored answers are filed under them.
import type { CreateFormInput, FormFields } from "./patch";
import type { Choice, Question, QuestionType } from "./schema";

export const NEEDS_CHOICES = new Set<QuestionType>(["dropdown", "radio", "checkboxes"]);

/**
 * One editable choice. `value` is "" until the choice is first saved; then it is kept. `seed` ends the value a new one
 * is saved under, so it never gets a removed choice's value, which past answers still hold.
 */
export type DraftChoice = { value: string; label: string; seed?: string };
/** One editable question; `uid` is a client-only React key, never sent. */
export type DraftQuestion = { uid: string; key: string; type: QuestionType; label: string; required: boolean; help: string; choices: DraftChoice[] };
/** What the sheet on a form's Questions tab edits: everything a visitor reads. */
export type QuestionsDraft = { name: string; intro: string; thanks: string; questions: DraftQuestion[] };

const CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
const random = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => CHARS[b % CHARS.length]).join("");
const uid = () => random(10);

/** A fresh question key (`q_` + 6 characters, matching checkQuestions' KEY), unlike any in `taken`. */
export function newKey(taken: Iterable<string>): string {
  const used = new Set(taken);
  let key: string;
  do key = `q_${random(6)}`; while (used.has(key));
  return key;
}

/** A choice value from its label (checkQuestions' CHOICE shape) and its seed, made unique against `taken`. */
export function choiceValue(label: string, taken: Iterable<string>, seed?: string): string {
  const used = new Set(taken);
  const words = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, seed ? 50 : 56) || "option";
  const base = seed ? `${words}-${seed}` : words;
  let value = base;
  for (let n = 2; used.has(value); n++) value = `${base}-${n}`;
  return value;
}

export const newChoice = (): DraftChoice => ({ value: "", label: "", seed: random(5) });

export const blankQuestion = (taken: Iterable<string>, type: QuestionType = "short"): DraftQuestion => ({
  uid: uid(), key: newKey(taken), type, label: "", required: false, help: "",
  choices: NEEDS_CHOICES.has(type) ? [newChoice(), newChoice()] : [],
});

/** What a new form starts with: name and email, both required. */
export const starterQuestions = (): Question[] => [
  { key: "name", type: "short", label: "Your name", required: true },
  { key: "email", type: "email", label: "Email", required: true },
];

export function draftFromQuestions(questions: Question[]): DraftQuestion[] {
  return questions.map((q) => ({
    uid: uid(), key: q.key, type: q.type, label: q.label, required: q.required === true, help: q.help ?? "",
    choices: (q.choices ?? []).map((c) => ({ ...c })),
  }));
}

/** The draft as checkQuestions expects it: trimmed, blank choices dropped, new choices given a value. */
export function questionsFromDraft(draft: DraftQuestion[]): Question[] {
  return draft.map((q) => {
    const base: Question = {
      key: q.key, type: q.type, label: q.label.trim(), required: q.required,
      ...(q.help.trim() ? { help: q.help.trim() } : {}),
    };
    if (NEEDS_CHOICES.has(q.type)) {
      const kept = q.choices.filter((c) => c.label.trim());
      const taken = kept.map((c) => c.value).filter(Boolean);
      base.choices = kept.map((c): Choice => {
        const value = c.value || choiceValue(c.label, taken, c.seed);
        if (!c.value) taken.push(value);
        return { value, label: c.label.trim() };
      });
    }
    return base;
  });
}

/** Whether two drafts would save the same questions (ignores client-only uids). */
export const sameQuestions = (a: QuestionsDraft, b: QuestionsDraft) =>
  a.name === b.name && a.intro === b.intro && a.thanks === b.thanks && JSON.stringify(questionsFromDraft(a.questions)) === JSON.stringify(questionsFromDraft(b.questions));

/** A link name from a form name: what checkQuestions' slug rules accept (a–z, 0–9, single hyphens, ≤ 40). */
export function slugFrom(name: string): string {
  const whole = name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const cut = (n: number) => whole.slice(0, n).replace(/-+$/, "");
  // A copy's address keeps its "-copy" however long the name is: without it, it is the first form's own.
  return whole.length > 40 && whole.endsWith("-copy") ? `${cut(35)}-copy` : cut(40);
}

/** The names a form can't take, as the table's own CHECK lists them (0005). */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set(["about", "admin", "api", "apply", "assets", "contact", "crm", "directory", "editing", "events", "fellowship", "forms", "f",
  "index", "join", "login", "members", "message-sent", "new", "partnerships", "partnership", "privacy", "review", "robots", "sitemap",
  "subscribed", "terms", "thanks", "thank-you", "newsletter", "spotlight", "membership", "internal", "static", "404", "media", "beacon", "places"]);

/** The first address nobody has and the site doesn't keep: the one asked for, else with -2, -3 … after it, held to 40 characters. */
export function freeSlug(slug: string, taken: Iterable<string>): string {
  const held = new Set([...taken, ...RESERVED_SLUGS]);
  if (!slug || !held.has(slug)) return slug;
  for (let n = 2; ; n++) {
    const next = `${slug.slice(0, 39 - String(n).length).replace(/-+$/, "")}-${n}`;
    if (!held.has(next)) return next;
  }
}

/** What a copy is made from: a custom form, or a built-in form's template (`built-in-copies.ts`). */
export type FormSource = Pick<FormFields, "name" | "intro" | "thanks" | "questions"> & Partial<Pick<FormFields, "closed_message" | "one_per_email" | "max_responses" | "confirm">>;
export const copyName = (from: FormSource) => `${from.name.slice(0, 73).trimEnd()} (copy)`;
/** Duplicate, on the page and through Eve: the source's words, questions and settings as a new form, closed and without its schedule. */
// ponytail: the schedule isn't copied — an old form's dates are usually past; set new ones in Settings.
export const copyOf = (from: FormSource, name: string, slug: string): CreateFormInput => ({
  intro: from.intro, thanks: from.thanks, closed_message: from.closed_message ?? "", one_per_email: from.one_per_email ?? false,
  max_responses: from.max_responses ?? null, confirm: from.confirm ?? false, questions: from.questions, name, slug, open: false,
});
