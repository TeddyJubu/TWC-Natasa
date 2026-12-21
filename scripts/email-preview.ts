// Dev only: writes every email the site sends, in the club's HTML layout, to one folder (TWCN-19), so a designer or
// the owner can open them in a browser: `npx tsx scripts/email-preview.ts [folder]` (default `email-preview/`, ignored
// by git). Each mail is `<kind>.html` beside its plain-text part `<kind>.txt`, and `index.html` lists them. The logo is
// inlined as a data address here; a sent mail carries it as an inline attachment instead. Sample names and links.
// Admin Mail's letter is written once more From each constellation address (`mail.reply.<address>`), under that
// constellation's logo (TWCN-27). The new-application alert is written once more in each constellation's banner
// (`banner.<constellation>`), to see the five colours and names beside the club's black banner on every other mail.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

process.env.APP_URL ||= "https://thewomenscollective.club";
process.env.BETTER_AUTH_SECRET ||= "preview-only-secret-preview-only-secret";

const { emailSamples } = await import("../src/test/email-samples");
const { emailHtml } = await import("../src/server/email-layout");
const { emailLogo } = await import("../src/server/email-logo");
const { CONSTELLATION_SENDERS, CONSTELLATION_COLOURS } = await import("../src/features/mail/senders");

const out = resolve(process.argv[2] ?? "email-preview");
mkdirSync(out, { recursive: true });
const logoSrc = (from?: string) => `data:image/png;base64,${emailLogo(from).base64}`;
const letter = emailSamples().find((s) => s.name === "mail.reply")!;
const alert = emailSamples().find((s) => s.name === "admin.application")!;
const samples: (typeof letter & { sender?: string })[] = [...emailSamples(), ...CONSTELLATION_SENDERS.map(([local]) => {
  const sender = `${local}@thewomenscollective.club`;
  return { ...letter, name: `mail.reply.${local}`, sender };
}), ...(Object.keys(CONSTELLATION_COLOURS) as (keyof typeof CONSTELLATION_COLOURS)[]).map((constellation) => ({
  ...alert, name: `banner.${constellation}`, mail: { ...alert.mail, look: { kind: "admin.application" as const, constellation } },
}))];
for (const { name, mail, sender } of samples) {
  writeFileSync(join(out, `${name}.html`), emailHtml(sender ? { ...mail, sender, contact: sender } : mail, { logoSrc: logoSrc(sender) }));
  writeFileSync(join(out, `${name}.txt`), `Subject: ${mail.subject}\n\n${mail.text}`);
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
writeFileSync(join(out, "index.html"), `<!doctype html><meta charset="utf-8"><title>Emails</title><body style="font-family:system-ui;margin:32px"><h1>Every email, in the layout</h1><ul>${
  samples.map((s) => `<li><a href="${s.name}.html">${esc(s.name)}</a>: ${esc(s.mail.subject)} (<a href="${s.name}.txt">text</a>)${s.copied ? " (text copied from its sender)" : ""}</li>`).join("")}</ul></body>`);
console.info(`${samples.length} emails written to ${out}`);
