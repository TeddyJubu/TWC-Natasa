// The AI parts' switch, the one call and what a model's answer is cleaned into (SYE-94). No provider is reached: the
// call goes to MockLanguageModelV4 from ai/test.
import { afterEach, describe, expect, it, vi } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { aiHelperOn, aiModel, anthropicOwnUrl, askModel, plainText } from "./ai";
import { fakeReply } from "./ai-fake";

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };
const answering = (text: string) => new MockLanguageModelV4({
  doGenerate: async () => ({ content: [{ type: "text", text }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] }),
});

// Built at runtime, so this file holds no literal the repository's secret scan (src/app/secrets.test.ts) reads as a key.
const KEY = ["ANTHROPIC", "API", "KEY"].join("_");

afterEach(() => vi.restoreAllMocks());

describe("the switch", () => {
  it("is off unless AI_HELPER is true and a key is set", async () => {
    for (const env of [{}, { AI_HELPER: "true" }, { AI_HELPER: "true", [KEY]: "  " }, { AI_HELPER: "1", [KEY]: "k" }, { AI_HELPER: "on", [KEY]: "k" }]) {
      expect(aiHelperOn(env)).toBe(false);
      expect(await aiModel(env)).toBeNull();
    }
    expect(aiHelperOn({ AI_HELPER: "true", [KEY]: "k" })).toBe(true);
  });
  it("makes the named model, Haiku by default, without calling it", async () => {
    const send = vi.spyOn(globalThis, "fetch");
    const model = await aiModel({ AI_HELPER: "true", [KEY]: "k" });
    expect(model).toMatchObject({ provider: expect.stringContaining("anthropic"), modelId: "claude-haiku-5-5" });
    expect(await aiModel({ AI_HELPER: "true", [KEY]: "k", AI_HELPER_MODEL: "claude-sonnet-5-5" })).toMatchObject({ modelId: "claude-sonnet-5-5" });
    expect(send).not.toHaveBeenCalled();
  });
  it("calls Anthropic's own API when ANTHROPIC_BASE_URL is blank, as the startup check allows", async () => {
    for (const ANTHROPIC_BASE_URL of ["", "  "]) {
      const send = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 500 }));
      vi.spyOn(console, "error").mockImplementation(() => {});
      const model = await aiModel({ AI_HELPER: "true", [KEY]: "k", ANTHROPIC_BASE_URL });
      await askModel(model!, { system: "s", prompt: "p", maxOutputTokens: 10, timeoutMs: 1000 });
      expect(String(send.mock.calls[0]![0])).toMatch(/^https:\/\/api\.anthropic\.com\/v1\//);
      vi.restoreAllMocks();
    }
  });
});

describe("the stand-in (AI_HELPER_MODEL=fake)", () => {
  it("answers outside production with no key and no network, and never in production", async () => {
    const send = vi.spyOn(globalThis, "fetch");
    const env = { AI_HELPER: "true", AI_HELPER_MODEL: "fake" };
    expect(aiHelperOn(env)).toBe(true);
    const model = await aiModel(env);
    expect(model).toMatchObject({ provider: "fake", modelId: "fake" });
    const ask = { maxOutputTokens: 100, timeoutMs: 1000 };
    expect(await askModel(model!, { ...ask, system: "s", prompt: "Write a line.\n\nHer notes:\npots,  stoneware" })).toBe("A draft from your notes: pots, stoneware.");
    expect(await askModel(model!, { ...ask, system: "s", prompt: "Facts:\n- grew up in Serbia\n- love jazz" })).toBe("You both grew up in Serbia, and love jazz.");
    expect(send).not.toHaveBeenCalled();
    expect(aiHelperOn({ ...env, NODE_ENV: "production" })).toBe(false);
    expect(await aiModel({ ...env, NODE_ENV: "production" })).toBeNull();
    expect(await aiModel({ ...env, NODE_ENV: "production", [KEY]: "k" })).toMatchObject({ provider: expect.stringContaining("anthropic") });
  });
  it("starts every summary with You both, as the page requires", () => {
    expect(fakeReply("Facts:\n")).toMatch(/^You both /);
  });
});

describe("anthropicOwnUrl", () => {
  it("allows only Anthropic's own API, or nothing set", () => {
    for (const ok of [undefined, "", " ", "https://api.anthropic.com", "https://api.anthropic.com/", "https://api.anthropic.com/v1", "https://api.anthropic.com/v1/"]) expect(anthropicOwnUrl(ok), ok).toBe(true);
    for (const bad of ["http://api.anthropic.com", "https://api.anthropic.com.evil.test", "https://evil.test/api.anthropic.com", "http://127.0.0.1:4010", "https://api.anthropic.com:8443/v1",
      "https://user@api.anthropic.com/v1", "https://api.anthropic.com/proxy", "https://api.anthropic.com/v1?x=1", "not a url"]) expect(anthropicOwnUrl(bad), bad).toBe(false);
  });
});

describe("askModel", () => {
  it("returns the model's text", async () => {
    expect(await askModel(answering("Hello"), { system: "s", prompt: "p", maxOutputTokens: 10, timeoutMs: 1000 })).toBe("Hello");
  });
  it("logs a failure without its message, and gives null", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = new MockLanguageModelV4({ doGenerate: async () => { throw Object.assign(new Error("secret notes: Maya 555-0100"), { statusCode: 529 }); } });
    expect(await askModel(failing, { system: "s", prompt: "p", maxOutputTokens: 10, timeoutMs: 1000 })).toBeNull();
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret|Maya|555/);
    expect(log.mock.calls[0]).toEqual(["[ai] call failed", "Error", 529]);
  });
  it("gives null when the model doesn't answer in time", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const slow = new MockLanguageModelV4({
      doGenerate: ({ abortSignal }) => new Promise((_, reject) => abortSignal?.addEventListener("abort", () => reject(new DOMException("timed out", "AbortError")))),
    });
    expect(await askModel(slow, { system: "s", prompt: "p", maxOutputTokens: 10, timeoutMs: 20 })).toBeNull();
  });
});

describe("plainText", () => {
  it("strips tags, markdown and control characters and cuts on a word", () => {
    expect(plainText('"**I make** <b>ceramics</b><script>alert(1)</script> in _Astoria_."', 160, true)).toBe("I make ceramicsalert(1) in Astoria.");
    expect(plainText("# Title\n- one\n- two\u0007", 160, true)).toBe("Title one two");
    expect(plainText("1 < 2 > 0 <img src=x onerror=alert(1)>", 160, true)).toBe("1 0");
    expect(plainText("one\n\n\n\ntwo  three", 160, false)).toBe("one\n\ntwo three");
    expect(plainText("word ".repeat(50), 23, true)).toBe("word word word word");
    expect(plainText("First sentence here. Second sentence that runs long", 36, true)).toBe("First sentence here.");
    expect([...plainText("é".repeat(300), 160, true)].length).toBe(160);
    expect(plainText("  “ ”  ", 160, true)).toBe("");
  });
});
