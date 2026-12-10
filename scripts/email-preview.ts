// Dev only: writes every email the site sends, in the club's HTML layout, to one folder (TWCN-19), so a designer or
// the owner can open them in a browser: `npx tsx scripts/email-preview.ts [folder]` (default `email-preview/`, ignored
// by git). Each mail is `<kind>.html` beside its plain-text part `<kind>.txt`, and `index.html` lists them. The logo is
// inlined as a data address here; a sent mail carries it as an inline attachment instead. Sample names and links.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

process.env.APP_URL ||= "https://thewomenscollective.club";
process.env.BETTER_AUTH_SECRET ||= "preview-only-secret-preview-only-secret";

const { emailSamples } = await import("../src/test/email-samples");
const { emailHtml } = await import("../src/server/email-layout");
const { EMAIL_LOGO_PNG_BASE64 } = await import("../src/server/email-logo");

const out = resolve(process.argv[2] ?? "email-preview");
mkdirSync(out, { recursive: true });
const logoSrc = `data:image/png;base64,${EMAIL_LOGO_PNG_BASE64}`;
const samples = emailSamples();
for (const { name, mail } of samples) {
  writeFileSync(join(out, `${name}.html`), emailHtml(mail, { logoSrc }));
  writeFileSync(join(out, `${name}.txt`), `Subject: ${mail.subject}\n\n${mail.text}`);
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
writeFileSync(join(out, "index.html"), `<!doctype html><meta charset="utf-8"><title>Emails</title><body style="font-family:system-ui;margin:32px"><h1>Every email, in the layout</h1><ul>${
  samples.map((s) => `<li><a href="${s.name}.html">${esc(s.name)}</a>: ${esc(s.mail.subject)} (<a href="${s.name}.txt">text</a>)${s.copied ? " (text copied from its sender)" : ""}</li>`).join("")}</ul></body>`);
console.info(`${samples.length} emails written to ${out}`);
