// The five points of her profile star as "My profile" counts them: what each one asks, how far she is, and what still
// lights it. The server decides whether a point is lit (`starOf`, lexicon.server.ts); these counts follow the same rules
// over what is saved, so the star, its panel and the five cards under it never disagree.
import { PROMPTS, PROMPT_ORDER, promotionEnded, type OwnLexicon, type PromptId, type StarPoint, type TabId } from "@/features/lexicon/prompts";
import type { Profile } from "@/features/members/queries";
import { filled } from "./lexicon-draft";

/** The points clockwise from the top, as the star draws them and the page numbers them. */
export const POINT_ORDER = ["cover", "story", "business", "looking", "favorites"] as const satisfies readonly StarPoint[];
export const POINT_LABEL: Record<StarPoint, string> = { cover: "Cover", story: "My story", business: "My business", looking: "Looking for", favorites: "Favorites" };
/** What the next point holds, under "Next" in the panel. */
export const POINT_ABOUT: Record<StarPoint, string> = {
  cover: "Your headshot, name, neighborhood and what you do. About 1 minute.",
  story: "Where you grew up, what you studied, your first job. About 2 minutes.",
  business: "What you do, and a project or a promotion. About 2 minutes.",
  looking: "One line on what you’re looking for right now. About 1 minute.",
  favorites: "A neighborhood spot, a book, a song. About 2 minutes.",
};
/** "Point 01". */
export const pointNumber = (point: StarPoint) => `Point 0${POINT_ORDER.indexOf(point) + 1}`;

export const COVER_PARTS = ["headshot", "name", "neighborhood", "profession"] as const;
export type CoverPart = (typeof COVER_PARTS)[number];
export const COVER_LABEL: Record<CoverPart, string> = { headshot: "Headshot", name: "Name", neighborhood: "Neighborhood", profession: "Profession" };
export type Cover = Record<CoverPart, boolean>;
export const coverOf = (profile: Profile, avatar?: string): Cover => ({
  headshot: !!avatar || !!profile.avatar_path, name: !!profile.full_name.trim(), neighborhood: !!profile.neighborhood, profession: !!profile.role_title.trim(),
});

/** A point's prompts, in the catalogue's order (★ first); the cover has none. */
export const promptsOf = (point: StarPoint): PromptId[] => (point === "cover" ? [] : PROMPT_ORDER.filter((id) => PROMPTS[id].tab === (point as TabId)));

/** One thing a point asks for: a part of the cover, or a prompt (a story's and the favorites' are whichever she answers). */
export type PointNeed = { key: string; label: string; done: boolean; part?: CoverPart; prompt?: PromptId };
export type PointProgress = { done: number; of: number; lit: boolean; needs: PointNeed[]; /** What to ask next, in order; a lit point's are its unanswered ones. */ open: PromptId[] };

const ANY = 3;

export function progressOf(point: StarPoint, saved: Pick<OwnLexicon, "answers" | "star">, cover: Cover): PointProgress {
  const lit = saved.star.points[point];
  const has = (id: PromptId) => filled(saved.answers[id]) && !promotionEnded(saved.answers[id]);
  if (point === "cover") {
    const needs = COVER_PARTS.map((part) => ({ key: part, label: COVER_LABEL[part], done: cover[part], part }));
    return { needs, done: needs.filter((n) => n.done).length, of: needs.length, lit, open: [] };
  }
  const ids = promptsOf(point);
  const open = ids.filter((id) => !has(id));
  const need = (id: PromptId): PointNeed => ({ key: id, label: PROMPTS[id].label, done: has(id), prompt: id });
  if (point === "business") {
    const second = has("project") || !has("promotion") ? "project" : "promotion";
    const extra = has("project") || has("promotion");
    const needs: PointNeed[] = [need("what_i_do"), { key: "second", label: extra ? PROMPTS[second].label : "A project or a promotion", done: extra, prompt: second }];
    // What lights it first, then the rest of the page.
    const first = needs.filter((n) => !n.done).map((n) => n.prompt!);
    return { needs, done: needs.filter((n) => n.done).length, of: 2, lit, open: [...first, ...open.filter((id) => !first.includes(id))] };
  }
  if (point === "looking") {
    const needs = [need("looking_for")];
    return { needs, done: needs[0]!.done ? 1 : 0, of: 1, lit, open };
  }
  const answered = ids.filter(has);
  const needs = [...answered, ...open].slice(0, ANY).map(need);
  return { needs, done: Math.min(answered.length, ANY), of: ANY, lit, open };
}

/** "3 of 4 done", "0 of 3 answers", "1 of 1 answer": the line under a point's name on the star. */
export const countLine = (point: StarPoint, p: Pick<PointProgress, "done" | "of">) =>
  `${p.done} of ${p.of} ${point === "cover" ? "done" : p.of === 1 ? "answer" : "answers"}`;

const SMALL = ["No", "One", "Two", "Three", "Four"];
/** "One answer left and this point lights up." */
export function leftLine(p: PointProgress) {
  const left = p.of - p.done;
  if (p.lit || left <= 0) return "This point is lit. Add more whenever you like.";
  return left === 1 ? "One answer left and this point lights up." : `${SMALL[left] ?? left} answers and this point lights up.`;
}

/** The first point that isn't lit, or the cover when all are: where the panel opens. */
export const firstOpenPoint = (star: OwnLexicon["star"]): StarPoint => POINT_ORDER.find((p) => !star.points[p]) ?? "cover";
export const nextPoint = (point: StarPoint): StarPoint => POINT_ORDER[(POINT_ORDER.indexOf(point) + 1) % POINT_ORDER.length]!;
