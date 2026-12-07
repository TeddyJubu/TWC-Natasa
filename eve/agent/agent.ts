import { defineAgent } from "eve";
import { anthropic } from "eve/models/anthropic";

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
  model: anthropic("claude-haiku-5-5"),
  modelContextWindowTokens: 1_000_000,
  build: { externalDependencies: ["@openuidev/lang-core"] },
  limits: {
    sessionUsage: ({ total }) => total.inputTokens - total.cacheReadTokens >= SESSION_INPUT || total.outputTokens >= SESSION_OUTPUT,
    sessionTimeoutMs: 24 * 60 * 60 * 1_000,
  },
  experimental: { workflow: { retention: 0 } },
});
