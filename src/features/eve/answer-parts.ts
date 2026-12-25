// One answer of Eve's: a sentence in markdown, then at most one card in a fenced block (eve/agent/instructions/openui.ts).
// The card's code starts with a `root =` statement; an answer that is only that code, unfenced, is a card too.
export type AnswerParts = { before: string; card: string; after: string };

const ROOT = /^\s*root\s*=/m;
/** A fence of three backticks that names openui, or whose first line of code is the card's; to its close or the end. */
const FENCE = /^[ \t]*```(?:[ \t]*openui[\w-]*[ \t]*\r?\n|[ \t]*\w*[ \t]*\r?\n(?=\s*root\s*=))([^]*?)(?:^[ \t]*```[ \t]*\r?$|(?![^]))/m;

/** The markdown around a card and the card's code; an answer with no card is all `before`. */
export function answerParts(text: string): AnswerParts {
  const fence = FENCE.exec(text);
  if (fence) return { before: text.slice(0, fence.index).trim(), card: fence[1].trim(), after: text.slice(fence.index + fence[0].length).trim() };
  const root = ROOT.exec(text);
  if (!root) return { before: text.trim(), card: "", after: "" };
  return { before: text.slice(0, root.index).trim(), card: text.slice(root.index).trim(), after: "" };
}
