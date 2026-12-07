import { describe, expect, it } from "vitest";
import { filled, lexiconChanges, rebaseDraft } from "./lexicon-draft";
import type { OwnLexicon } from "@/features/lexicon/prompts";

const saved: Pick<OwnLexicon, "answers" | "visibility" | "cardPrompts" | "currently"> = {
  answers: { book: { kind: "title", title: "Middlemarch" }, spot: { kind: "name", name: "Café Grumpy" } },
  visibility: { story: "members", business: "everyone", looking: "members", favorites: "members", fun: "members", month: "members", articles: "everyone" },
  cardPrompts: ["book"],
  currently: "baking",
};

describe("lexiconChanges: exactly what Save sends", () => {
  it("is empty when nothing changed", () => expect(lexiconChanges(saved, structuredClone(saved))).toEqual({}));
  it("sends a changed answer, a cleared one as null, a changed tab, the picks and the trimmed line", () => {
    const draft = structuredClone(saved);
    draft.answers.book = { kind: "title", title: "Middlemarch", by: "George Eliot" };
    draft.answers.spot = { kind: "name", name: "  " };
    draft.answers.motto = { kind: "line", text: "" };
    draft.visibility.story = "hidden";
    draft.cardPrompts = ["book", "spot"];
    draft.currently = " baking bread ";
    expect(lexiconChanges(saved, draft)).toEqual({
      answers: { book: { kind: "title", title: "Middlemarch", by: "George Eliot" }, spot: null },
      visibility: { story: "hidden" },
      cardPrompts: ["book", "spot"],
      currently: "baking bread",
    });
  });
  it("counts a value with no words in it as no answer", () => {
    expect(filled({ kind: "places", places: [{ place: " " }] })).toBe(false);
    expect(filled({ kind: "list", items: ["", "Branding"] })).toBe(true);
    expect(filled(undefined)).toBe(false);
  });
});

describe("rebaseDraft: newer saved data under the draft", () => {
  it("takes the new value where she changed nothing, and keeps her edits", () => {
    const draft = structuredClone(saved);
    draft.answers.spot = { kind: "name", name: "Ovenly" };
    const fresh = structuredClone(saved);
    fresh.answers.looking_for = { kind: "line", text: "A venue" };
    fresh.answers.spot = { kind: "name", name: "Somewhere else" };
    fresh.currently = "on holiday";
    const next = rebaseDraft(saved, fresh, draft);
    expect(next.answers.looking_for).toEqual({ kind: "line", text: "A venue" });
    expect(next.answers.spot).toEqual({ kind: "name", name: "Ovenly" });
    expect(next.currently).toBe("on holiday");
    expect(lexiconChanges(fresh, next)).toEqual({ answers: { spot: { kind: "name", name: "Ovenly" } } });
  });
});
