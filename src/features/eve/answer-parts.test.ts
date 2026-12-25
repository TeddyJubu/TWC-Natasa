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
});
