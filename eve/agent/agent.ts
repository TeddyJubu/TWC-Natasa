import { createFireworks } from "@ai-sdk/fireworks";
import { defineAgent } from "eve";

// DeepSeek V4.1 Flash 1214 on Fireworks (owner, 2026-12-25). The address is written out, so no setting can send the
// club's records anywhere else. Every call goes to the same cache (x-session-affinity): Eve's long instructions are the
// same for each admin, and cached input costs a fiftieth.
const fireworks = createFireworks({
  apiKey: process.env.FIREWORKS_API_KEY,
  baseURL: "https://api.fireworks.ai/inference/v1",
  headers: { "x-session-affinity": "eve" },
});

// No shell, files, web or subagents: Eve can only reach the club through the three tools in ./tools.
// Limits and retention (audit A-37, owner's answer 2026-12-05: a daily cap per admin, conversations gone after 30
// days): one conversation spends at most SESSION_INPUT new input and SESSION_OUTPUT output tokens in all (`total`, so
// no continuation raises it), then Eve pauses with a budget prompt, which the chat answers by ending the conversation
// (eve-llm.ts); a conversation ends after a day without a message, and Eve requests deletion of its run data when it
// ends (retention 0). The app caps each admin's messages a day and ends any conversation 30 days old (eve.server.ts).
const SESSION_INPUT = 400_000;
const SESSION_OUTPUT = 40_000;

export default defineAgent({
  defaultTools: false,
  model: fireworks("accounts/fireworks/models/deepseek-v4p1-flash-1214"),
  reasoning: "low",
  modelContextWindowTokens: 1_000_000,
  build: { externalDependencies: ["@openuidev/lang-core"] },
  limits: {
    sessionUsage: ({ total }) => total.inputTokens - total.cacheReadTokens >= SESSION_INPUT || total.outputTokens >= SESSION_OUTPUT,
    sessionTimeoutMs: 24 * 60 * 60 * 1_000,
  },
  experimental: { workflow: { retention: 0 } },
});
