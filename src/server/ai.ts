// Server-only: the Lexicon's AI parts (Nataša's spec §10.4 "Help me write it", §11.10; SYE-94,
// docs/superpowers/specs/2026-12-07-lexicon-ai-design.md). The one module that reads their switch and key and the one that
// loads the AI SDK, lazily, so no page carries it. Off unless AI_HELPER is "true" and ANTHROPIC_API_KEY is set; off,
// `aiModel()` is null and nothing calls a model. Every answer goes through `plainText` before anyone sees it.
// Members' words go to Anthropic's own API and nowhere else: a production start refuses ANTHROPIC_BASE_URL pointing
// elsewhere (`anthropicOwnUrl`, checkProductionEnv). Outside production AI_HELPER_MODEL=fake selects a stand-in
// (ai-fake.ts) that needs no key and reaches no network.
import type { LanguageModel } from "ai";
import { FAKE_AI_MODEL, fakeModel } from "./ai-fake";

type Env = Record<string, string | undefined>;

/** The model when AI_HELPER_MODEL names none: Anthropic's small, cheap one. */
export const DEFAULT_AI_MODEL = "claude-haiku-5-5";

/** Anthropic's own API, the only address the AI parts call in production. */
export const ANTHROPIC_API = "https://api.anthropic.com/v1";

/** Whether AI_HELPER_MODEL selects the stand-in: never in production. */
export const fakeAiOn = (env: Env = process.env): boolean => env.NODE_ENV !== "production" && env.AI_HELPER_MODEL?.trim() === FAKE_AI_MODEL;

/** Whether the AI parts are on: the switch and a key (or, outside production, the stand-in), from the server's environment. */
export const aiHelperOn = (env: Env = process.env): boolean => env.AI_HELPER === "true" && (!!env.ANTHROPIC_API_KEY?.trim() || fakeAiOn(env));

/**
 * Whether ANTHROPIC_BASE_URL, which the provider reads on its own, leaves calls on Anthropic's API: unset, or
 * `https://api.anthropic.com` (with or without `/v1`) and nothing else.
 */
export function anthropicOwnUrl(value: string | undefined): boolean {
  const raw = value?.trim();
  if (!raw) return true;
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  return url.protocol === "https:" && url.host === "api.anthropic.com" && !url.username && !url.password && /^\/(v1\/?)?$/.test(url.pathname) && !url.search && !url.hash;
}

/** The model to call, or null while the parts are off. */
export async function aiModel(env: Env = process.env): Promise<LanguageModel | null> {
  if (!aiHelperOn(env)) return null;
  if (fakeAiOn(env)) return fakeModel();
  const { createAnthropic } = await import("@ai-sdk/anthropic");
  // The address passed explicitly, so a blank ANTHROPIC_BASE_URL means Anthropic's own, as at startup, instead of
  // the provider's own read of the variable refusing it.
  return createAnthropic({ apiKey: env.ANTHROPIC_API_KEY!.trim(), baseURL: env.ANTHROPIC_BASE_URL?.trim() || ANTHROPIC_API })(env.AI_HELPER_MODEL?.trim() || DEFAULT_AI_MODEL);
}

export type Ask = { system: string; prompt: string; maxOutputTokens: number; timeoutMs: number };

/**
 * One call: the model's text, or null on any failure or timeout. No retries; a failure is one log line with the
 * error's name and status, never its message, which can quote the prompt.
 */
export async function askModel(model: LanguageModel, ask: Ask): Promise<string | null> {
  try {
    const { generateText } = await import("ai");
    const { text } = await generateText({
      model, system: ask.system, prompt: ask.prompt, maxOutputTokens: ask.maxOutputTokens, temperature: 0.6, maxRetries: 0, timeout: ask.timeoutMs,
    });
    return text;
  } catch (error) {
    const e = error as { name?: unknown; statusCode?: unknown } | null;
    console.error("[ai] call failed", typeof e?.name === "string" ? e.name : "Error", typeof e?.statusCode === "number" ? e.statusCode : "");
    return null;
  }
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

/**
 * A model's answer as plain text a member may see: no control characters, HTML tags or markdown marks, outer quotes
 * gone, one line when `oneLine` (else at most one blank line between paragraphs), cut on a word to `max` characters.
 */
export function plainText(raw: string, max: number, oneLine: boolean): string {
  let t = raw.replace(/\r\n?/g, "\n").replace(CONTROL, "").replace(/<[^>]*>/g, "").replace(/[<>]/g, "")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "").replace(/^\s*[-*+]\s+/gm, "").replace(/[*_`~]+/g, "");
  t = oneLine ? t.replace(/\s+/g, " ") : t.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n");
  t = t.trim().replace(/^["“”'‘’]+|["“”'‘’]+$/g, "").trim();
  const chars = [...t];
  if (chars.length <= max) return t;
  const cut = chars.slice(0, max).join("");
  const sentence = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  if (sentence >= max / 2) return cut.slice(0, sentence + 1);
  const space = cut.search(/\s\S*$/);
  return (space > 0 ? cut.slice(0, space) : cut).trim();
}
