import { defineEvalConfig } from "eve/evals";

// Every eval stubs Eve's three tools with records shaped as the app's reads return them (src/features/eve/catalog.server.ts),
// so they run against `eve dev` with no app and no member data. The channel grants stubs only to a local dev caller.
export default defineEvalConfig({ maxConcurrency: 4 });
