// Server-only: a stand-in model for local runs, renders and e2e (AI_HELPER_MODEL=fake with AI_HELPER=true, never in
// production: ai.ts selects it only outside it, and checkProductionEnv refuses it there). It answers at once, with no
// network and no key, from the prompt alone: a draft that repeats her notes, or a "You both" sentence from the facts,
// so the dialog and the summary can be seen and tested without pointing the real provider somewhere else.
import type { LanguageModel } from "ai";

/** The AI_HELPER_MODEL value that selects this stand-in. */
export const FAKE_AI_MODEL = "fake";

/** The answer for one prompt: the summary's `Facts:` list as one sentence, else her notes as a draft. */
export function fakeReply(prompt: string): string {
  if (prompt.startsWith("Facts:")) {
    const facts = [...prompt.matchAll(/^- (.+)$/gm)].map((m) => m[1].trim()).filter(Boolean);
    return `You both ${facts.join(", and ") || "belong to the collective"}.`;
  }
  const notes = (prompt.split("Her notes:\n")[1] ?? "").trim().replace(/\s+/g, " ");
  return notes ? `A draft from your notes: ${notes}.` : "A draft from your notes.";
}

type Message = { role: string; content: string | { type: string; text?: string }[] };
const userText = (prompt: Message[]) =>
  prompt.filter((m) => m.role === "user").map((m) => typeof m.content === "string" ? m.content : m.content.map((p) => p.text ?? "").join("")).join("\n");

/** The stand-in, shaped as the AI SDK's language model (specification v4). */
export function fakeModel(): Exclude<LanguageModel, string> {
  const usage = { inputTokens: { total: 0, noCache: 0, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 0, text: 0, reasoning: undefined } };
  const model = {
    specificationVersion: "v4",
    provider: "fake",
    modelId: FAKE_AI_MODEL,
    supportedUrls: {},
    doGenerate: async ({ prompt }: { prompt: Message[] }) => ({
      content: [{ type: "text", text: fakeReply(userText(prompt)) }],
      finishReason: { unified: "stop", raw: undefined },
      usage,
      warnings: [],
    }),
    doStream: async () => { throw new Error("The fake model does not stream."); },
  };
  return model as unknown as Exclude<LanguageModel, string>;
}
