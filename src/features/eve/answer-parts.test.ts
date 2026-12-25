// Eve's answers are a sentence and at most one card (eve/agent/instructions/openui.ts): each part is drawn as what it is.
import { describe, expect, it } from "vitest";
import { answerParts } from "./answer-parts";

const CARD = 'root = Card([tbl])\ntbl = Table([Col("Member", "string")], [["Rosa"]])';

describe("answerParts", () => {
  it("keeps the sentence, the card and what follows it apart", () => {
    expect(answerParts(`One member is new.\n\n\`\`\`openui-lang\n${CARD}\n\`\`\`\n\nShall I open **her page**?`))
      .toEqual({ before: "One member is new.", card: CARD, after: "Shall I open **her page**?" });
  });
  it("reads a card whose block isn't closed yet, or names no language", () => {
    expect(answerParts(`New:\n\`\`\`openui-lang\n${CARD}`)).toEqual({ before: "New:", card: CARD, after: "" });
    expect(answerParts(`New:\n\`\`\`\n${CARD}\n\`\`\``)).toEqual({ before: "New:", card: CARD, after: "" });
  });
  it("reads a card with no block around it, with or without a sentence first", () => {
    expect(answerParts(CARD)).toEqual({ before: "", card: CARD, after: "" });
    expect(answerParts(`New:\n${CARD}`)).toEqual({ before: "New:", card: CARD, after: "" });
  });
  it("leaves plain markdown and any other code block alone", () => {
    expect(answerParts("Rosa is **approved**.")).toEqual({ before: "Rosa is **approved**.", card: "", after: "" });
    const code = "Use this:\n```text\nhello\n```";
    expect(answerParts(code)).toEqual({ before: code, card: "", after: "" });
  });

  describe("while the answer is still arriving", () => {
    const so = (text: string) => answerParts(text, true);
    it("never shows a fence that is only partly there, at any length of it", () => {
      const open = "```openui-lang";
      for (let n = 1; n <= open.length; n++) {
        expect(so(`New this week:\n${open.slice(0, n)}`), open.slice(0, n)).toEqual({ before: "New this week:", card: "", after: "" });
      }
      expect(so(`New this week:\n${open}\n`)).toEqual({ before: "New this week:", card: "", after: "" });
      expect(so("```")).toEqual({ before: "", card: "", after: "" });
    });
    it("holds back an unnamed fence until its first statement can be told from other code", () => {
      for (const body of ["", "r", "ro", "roo", "root", "root "]) expect(so(`New:\n\`\`\`\n${body}`), JSON.stringify(body)).toEqual({ before: "New:", card: "", after: "" });
      expect(so("New:\n```\nroot =")).toEqual({ before: "New:", card: "root =", after: "" });
      // Other code is code: shown once it is known to be.
      expect(so("Use:\n```text\nhel")).toEqual({ before: "Use:\n```text\nhel", card: "", after: "" });
    });
    it("draws a card as it grows, without the fence that closes it a character at a time", () => {
      expect(so("New:\n```openui-lang\nroot = Card([tb")).toEqual({ before: "New:", card: "root = Card([tb", after: "" });
      expect(so(`New:\n\`\`\`openui-lang\n${CARD}\n\``).card).toBe(CARD);
      expect(so(`New:\n\`\`\`openui-lang\n${CARD}\n\`\``).card).toBe(CARD);
      expect(so(`New:\n\`\`\`openui-lang\n${CARD}\n\`\`\``).card).toBe(CARD);
      expect(so(`New:\n\`\`\`openui-lang\n${CARD}\n\`\`\`\n\nThen`)).toEqual({ before: "New:", card: CARD, after: "Then" });
    });
    it("reads a finished answer as a finished one does, and leaves ordinary markdown whole", () => {
      const done = `One member is new.\n\n\`\`\`openui-lang\n${CARD}\n\`\`\`\n\nShall I open **her page**?`;
      expect(so(done)).toEqual(answerParts(done));
      expect(so("Use `id` here and `name` there.")).toEqual({ before: "Use `id` here and `name` there.", card: "", after: "" });
      expect(so("A sentence.")).toEqual({ before: "A sentence.", card: "", after: "" });
    });
  });
});
