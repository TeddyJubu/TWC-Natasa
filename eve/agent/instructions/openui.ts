import { generateSystemPrompt, type SystemPromptSpec } from "@openuidev/lang-core";
import { defineInstructions } from "eve/instructions";
import librarySpec from "../generated/spec.json" with { type: "json" };

const { promptOptions, ...library } = librarySpec;

// An answer opens with a sentence and holds at most one card, in a fenced block (EveChat.tsx draws both). Told to answer
// in the component language alone, as the library's own preamble says, DeepSeek V4.1 Flash didn't write the answer: with
// all it needed in hand it called another tool 20 times out of 20, and with this wording once or not at all
// (2026-12-25, replayed requests). The library's examples are left out: demo pages (a delete dialog, a contact form),
// each an answer that starts with code.
const WHEN = `
## When to use components

Every answer starts with a plain sentence that answers her, in markdown. For a short answer, that is the whole reply. When you are showing several records, a comparison or a chart, put one card after that sentence: a fenced block that opens with \`\`\`openui-lang and holds the component language below, with \`root = Card(...)\` as its first line. Say nothing twice: the card holds the records, the sentence says what they show. Never include images or links to other websites.
`;

const PREAMBLE = "The component language (openui-lang) is a declarative UI language. It goes only inside that fenced block, and the block holds nothing else.";

const EXAMPLE = `Two members in Astoria joined this month.

\`\`\`openui-lang
root = Card([tbl, followUps])
tbl = Table([Col("Member", "string"), Col("Plan", "string")], [["Ana Ruiz", "Business"], ["Mei Chen", "Member"]])
followUps = FollowUpBlock([FollowUpItem("Show me Ana Ruiz")])
\`\`\``;

const FINISHING = `
## Finishing

As soon as the tools have given you what answers her question, write the answer as your reply. Don't call another tool first, never repeat a lookup you already have the answer to, and don't look up extras she didn't ask for. When a lookup fails, try it once more at most, then tell her what you couldn't read.
`;

export default defineInstructions({
  content: `${WHEN}\n${generateSystemPrompt({ library, promptOptions: { ...promptOptions, preamble: PREAMBLE, examples: [EXAMPLE] } } as SystemPromptSpec)}\n${FINISHING}`,
});
