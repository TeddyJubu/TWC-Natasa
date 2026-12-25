// One answer of Eve's: a sentence in markdown, then at most one card in a fenced block (eve/agent/instructions/openui.ts).
// The card's code starts with a `root =` statement; an answer that is only that code, unfenced, is a card too.
export type AnswerParts = { before: string; card: string; after: string };

const ROOT = /^\s*root\s*=/m;
/** A fence of three backticks that names openui, or whose first line of code is the card's; to its close or the end. */
const FENCE = /^[ \t]*```(?:[ \t]*openui[\w-]*[ \t]*\r?\n|[ \t]*\w*[ \t]*\r?\n(?=\s*root\s*=))([^]*?)(?:^[ \t]*```[ \t]*\r?$|(?![^]))/m;

/**
 * While an answer is still arriving, the end of the text may be a fence that is only partly there: one or two backticks, a
 * fence line with no newline after it yet, or a fence whose first word of code is only begun. Drawn as it is, it would show
 * the card's code for a moment, so it is held back until it can be read as what it is.
 */
const HELD_FENCE = /(?:^|\n)[ \t]*(?:`{1,2}|`{3}[ \t]*[\w-]*)[ \t]*$/;
const HELD_START = /(?:^|\n)[ \t]*```[ \t]*(?:openui[\w-]*)?[ \t]*\r?\n\s*(?:r(?:o(?:o(?:t[ \t]*)?)?)?)?$/;
const heldBack = (text: string): string => {
  const held = HELD_START.exec(text) ?? HELD_FENCE.exec(text);
  return held ? text.slice(0, held.index) : text;
};

/** A link or the start of one at the very end of the prose (`[the member l`, `[Rosa](/admin/me`): shown whole or not at all. */
const HELD_LINK = /\[[^\]\n]*\]?(?:\([^)\n]*)?$/;
const holdLink = (prose: string): string => {
  const held = HELD_LINK.exec(prose);
  return held ? prose.slice(0, held.index).trimEnd() : prose;
};

/**
 * The markdown around a card and the card's code; an answer with no card is all `before`. `streaming` is for text that
 * is still arriving: what is only partly there of a fence is left out, so no code shows before the card is drawn.
 */
export function answerParts(whole: string, streaming = false): AnswerParts {
  const text = streaming ? heldBack(whole) : whole;
  const prose = (end: string) => (streaming ? holdLink(end.trim()) : end.trim());
  const fence = FENCE.exec(text);
  if (fence) return { before: text.slice(0, fence.index).trim(), card: fence[1].trim(), after: prose(text.slice(fence.index + fence[0].length)) };
  const root = ROOT.exec(text);
  if (!root) return { before: prose(text), card: "", after: "" };
  return { before: text.slice(0, root.index).trim(), card: text.slice(root.index).trim(), after: "" };
}
