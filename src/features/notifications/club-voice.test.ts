// The club speaks, never a person (owner's order, 2026-12-21, from Natasa's "Welcome Package" note: the emails must say
// The Women's Collective, never Natasa). Every email the site writes itself (each sample of every kind, the ready-made
// automations, the welcome, the footer and the sender's name) is in the club's voice: "we", signed with the club's
// name, and never the admin's own name as its sender, a personal sign-off or a person's "I". What a person typed into a
// mail (a member's note, an admin's cancel note, admin Mail's replies, which are an admin's own words) is hers, not the
// club's, and is left out. A failing line here means a template has started to speak for one person.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RECIPES } from "@/features/automations/recipes";
import { CONSTELLATION_SENDERS, CLUB_NAME, senderName } from "@/features/mail/senders";
import { emailHtml } from "@/server/email-layout";
import { sendEmail } from "@/server/email";
import { emailSamples, TYPED_WORDS } from "@/test/email-samples";

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://club.test");
  vi.stubEnv("BETTER_AUTH_SECRET", "a-test-secret-that-is-long-enough-123");
  vi.stubEnv("EMAIL_FROM", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** The admin's own name, in the spellings she and the code use, with or without the háček. */
const ADMIN_NAME = /nata[sš]a|natasha/i;
/** A line that closes a letter: the next line says who it is from. */
const CLOSING = /^(warmly|warm regards|best|best wishes|best regards|kind regards|regards|love|with love|xoxo|cheers|yours|yours truly|sincerely|thanks|thank you|talk soon|see you soon|take care|wishing you all the best|hugs)[,!.]?$/i;
/** What a letter's signature may be: the club's name, with either apostrophe. */
const CLUB_SIGN = /^The Women['’]s Collective$/;
/** A person speaking as herself. */
const AS_A_PERSON = /\b(I|I['’](?:m|d|ll|ve)|me|my|mine|myself)\b/;

/** The club's own words in a mail: a person's typed words, the quoted buttons and checkbox labels of the site ("Keep my membership"), and a link's label ("Add my photo: …", the reader's own button) set aside. */
function clubWords(text: string): string {
  let words = text;
  for (const typed of Object.values(TYPED_WORDS)) words = words.split(typed).join("");
  return words.split("\n").filter((line) => !/^[^:]{1,60}:\s+(https?:\/\/|\{\{)\S*$/.test(line.trim())).join("\n").replace(/“[^”]*”|"[^"]*"/g, "");
}

/** Lines in which a template speaks as a person, with why. */
function personalLines(text: string): string[] {
  const lines = clubWords(text).split("\n").map((l) => l.trim());
  const found: string[] = [];
  for (const [i, line] of lines.entries()) {
    if (ADMIN_NAME.test(line)) found.push(`names the admin: ${line}`);
    if (AS_A_PERSON.test(line)) found.push(`says I or me: ${line}`);
    if (CLOSING.test(line)) {
      const next = lines.slice(i + 1).find(Boolean);
      if (!next || !CLUB_SIGN.test(next)) found.push(`signs off as ${next ? `“${next}”` : "no one"}: ${line}`);
    }
  }
  return found;
}

describe("the club's voice", () => {
  it("speaks as the club in every email the site writes itself, every kind", () => {
    const samples = emailSamples().filter((s) => !s.mail.look?.reply);
    expect(samples.length).toBeGreaterThan(50);
    for (const { name, mail } of samples) {
      expect(personalLines(`${mail.subject}\n${mail.text}`), name).toEqual([]);
    }
  });

  it("leaves a person's own words to her: admin Mail's replies are an admin's, and not scanned", () => {
    const reply = emailSamples().find((s) => s.mail.look?.reply)!;
    expect(reply.name).toBe("mail.reply");
    expect(personalLines("Dear Ana,\n\nI’ll send it Monday.\n\nWarmly,\nNataša")).toHaveLength(3);
    expect(personalLines("Dear Ana,\n\nWe’ll send it Monday.\n\nWarmly,\nThe Women’s Collective")).toEqual([]);
    expect(personalLines(`Hi,\n\n“${TYPED_WORDS.coffee}”\n\nOpen my profile: https://club.test/account\n\nChoose "Keep my membership" before then.`)).toEqual([]);
  });

  it("signs every ready-made automation's email as the club, and has it say \"we\"", () => {
    let emails = 0;
    for (const recipe of RECIPES) {
      for (const node of recipe.graph.nodes) {
        const config = node.config as { subject?: string; body?: string };
        if ((node.kind !== "email" && node.kind !== "reply") || !config.body) continue;
        emails++;
        const text = `${config.subject ?? ""}\n${config.body}`;
        expect(personalLines(text), `${recipe.id}/${node.id}`).toEqual([]);
        if (node.kind === "email") expect(config.body.trimEnd().split("\n").pop(), `${recipe.id}/${node.id}`).toMatch(CLUB_SIGN);
      }
      expect(`${recipe.name} ${recipe.about}`, recipe.id).not.toMatch(ADMIN_NAME);
    }
    expect(emails).toBeGreaterThanOrEqual(4);
  });

  it("sends the welcome, the decision and the account mails signed by the club alone", () => {
    for (const name of ["decision.welcome", "decision.decline", "account.confirm_email", "automation.email"]) {
      const { mail } = emailSamples().find((s) => s.name === name)!;
      expect(personalLines(mail.text), name).toEqual([]);
    }
    const welcome = emailSamples().find((s) => s.name === "decision.welcome")!.mail.text.trimEnd().split("\n").pop();
    expect(welcome).toMatch(CLUB_SIGN);
  });

  it("adds no name of hers in the layout: the header, the footer and the sender", () => {
    for (const { name, mail } of emailSamples()) {
      expect(emailHtml(mail).replace(/<head>[\s\S]*?<\/head>/, ""), name).not.toMatch(ADMIN_NAME);
    }
  });

  it("is the club that sends: its name is the display name, whatever EMAIL_FROM carries, and nothing is replied to a person", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true })));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("CF_EMAIL_ACCOUNT_ID", "acct");
    vi.stubEnv("CF_EMAIL_API_TOKEN", "token");
    vi.stubEnv("NODE_ENV", "production");
    for (const from of ["", "info@thewomenscollective.club", "Nataša Example <info@thewomenscollective.club>"]) {
      vi.stubEnv("EMAIL_FROM", from);
      await sendEmail({ to: "ana@example.com", subject: "Hello", text: "Hi Ana,\n\nWe’re so glad you’re here.\n\nThe Women’s Collective\n" });
    }
    for (const call of fetchMock.mock.calls) {
      const body = JSON.parse((call as unknown as [string, RequestInit])[1].body as string) as Record<string, unknown> & { from: { name?: string } };
      expect(body.from.name).toBe(CLUB_NAME);
      expect(Object.keys(body)).not.toContain("reply_to");
      expect(JSON.stringify(body.from)).not.toMatch(ADMIN_NAME);
    }
    expect(senderName("info@thewomenscollective.club")).toBe("The Women's Collective");
    for (const [local, c] of CONSTELLATION_SENDERS) expect(senderName(`${local}@thewomenscollective.club`), local).toBe(`The Women's Collective — ${c.place}`);
  });
});

describe("the senders' source", () => {
  /** The words in a file's string literals, templates and JSX text, never its comments. */
  function words(path: string): string[] {
    const file = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const out: string[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node)) out.push(node.text);
      ts.forEachChild(node, visit);
    };
    visit(file);
    return out;
  }
  /** Every module that sends a mail, and every one that writes mail text. */
  const senders = () => {
    const calling = execFileSync("git", ["grep", "-l", "-E", "(notify|notifyAdmins|notifyNow|confirmSubmitter|enqueueEmail|sendEmail)\\(", "--", "src", ":!*.test.ts", ":!*.test.tsx"], { encoding: "utf8" }).trim().split("\n");
    const writing = execFileSync("git", ["ls-files", "src", ":!*.test.ts", ":!*.test.tsx"], { encoding: "utf8" }).trim().split("\n")
      .filter((f) => /(^|\/)(texts|auth-texts|recipes|decline-email|link-email|zoom-mail|[\w-]*-mail|[\w-]*-email)(\.server)?\.ts$/.test(f) || /approval-email\.server\.ts$/.test(f));
    return [...new Set([...calling, ...writing])].filter((f) => /\.tsx?$/.test(f)).sort();
  };

  it("has no string anywhere in what sends mail that names the admin (comments aside)", () => {
    const files = senders();
    expect(files.length).toBeGreaterThan(25);
    const named = files.flatMap((f) => words(f).filter((w) => ADMIN_NAME.test(w)).map((w) => `${f}: ${w.slice(0, 80)}`));
    expect(named).toEqual([]);
  });

  it("writes the welcome and the decision in the club's voice, from the source itself", () => {
    for (const file of ["src/features/admin/approval-email.server.ts", "src/features/admin/decline-email.ts", "src/server/auth-texts.ts"]) {
      for (const w of words(file).filter((s) => s.includes("\n"))) expect(personalLines(w), file).toEqual([]);
    }
  });
});
