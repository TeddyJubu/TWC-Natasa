// Dev only: writes every automation email (the four live drafts' words, the builder's ready-made ones and the two blank
// layouts) in the designed layout, once for each of the five constellations and once for a reader with none, to look at
// before an automation is switched on: `npx tsx scripts/email-automation-preview.ts [folder] [words.json]`. The optional
// JSON is `{ "<name>": { "subject": "…", "body": "…", "art": "…" } }` (the drafts' words, read from the admin page);
// without it only the builder's ready-made emails are drawn. Sample name and links, no member's data.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

process.env.APP_URL ||= "https://thewomenscollective.club";
process.env.BETTER_AUTH_SECRET ||= "preview-only-secret-preview-only-secret";
process.env.EMAIL_FROM ||= "info@thewomenscollective.club";

const { emailHtml } = await import("../src/server/email-layout");
const { HOODS } = await import("../src/server/email-hoods");
const { automationEmail, tagValues } = await import("../src/features/automations/engine.server");
const { RECIPES } = await import("../src/features/automations/recipes");

type Words = { subject: string; body: string; art?: string };
const words: Record<string, Words> = {};
for (const recipe of RECIPES) for (const n of recipe.graph.nodes) if (n.kind === "email" && n.config.subject) words[`recipe-${recipe.id}-${n.id}`] = { subject: n.config.subject, body: n.config.body };
words["blank-picture"] = { subject: "", body: "", art: "three-things" };
words["blank-letter"] = { subject: "", body: "" };
if (process.argv[3]) Object.assign(words, JSON.parse(readFileSync(process.argv[3], "utf8")) as Record<string, Words>);

const out = resolve(process.argv[2] ?? "email-automation-preview");
mkdirSync(out, { recursive: true });
const FOOT = "To stop emails like this (Community), turn them off in one click: https://thewomenscollective.club/unsubscribe#t=sample\nChoose what we email you: https://thewomenscollective.club/account/notifications";
const readers: (keyof typeof HOODS | "none")[] = [...(Object.keys(HOODS) as (keyof typeof HOODS)[]), "none"];
const names: string[] = [];
for (const [name, w] of Object.entries(words)) {
  const mail = automationEmail({ subject: w.subject, body: w.body }, tagValues("Ana Sample"));
  for (const reader of readers) {
    const look = { kind: "automation.email" as const, automation: true as const, ...(reader === "none" ? {} : { hood: reader }), ...(w.art ? { art: w.art as never } : {}) };
    const file = `${name}.${reader}`;
    writeFileSync(join(out, `${file}.html`), emailHtml({ to: "ana@example.test", subject: mail.subject, text: `${mail.text}\n${FOOT}\n`, look }));
    names.push(file);
  }
}
writeFileSync(join(out, "index.json"), JSON.stringify(names));
console.info(`${names.length} emails written to ${out}`);
