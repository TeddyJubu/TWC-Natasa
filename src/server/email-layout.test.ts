// The club's email layout (TWCN-19): every email the site sends keeps its plain text as written and gets the same
// words in HTML, with nothing fetched from anywhere, its one-click lines where it had them, a person's initials and
// never her portrait, and the decline email's text byte for byte.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KINDS, bellOnly, isRequired, type Kind } from "@/features/notifications/catalogue";
import { DECLINE_SUBJECT, declineText } from "@/features/admin/decline-email";
import { emailSamples } from "@/test/email-samples";
import { openDb } from "./db";
import { sendEmail, type Email } from "./email";
import { BUTTON_MAX, emailHtml, parseText, readLook } from "./email-layout";
import { EMAIL_LOGO_PNG_BASE64 } from "./email-logo";
import { enqueueEmail, runOutbox } from "./outbox";

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://club.test");
  vi.stubEnv("BETTER_AUTH_SECRET", "a-test-secret-that-is-long-enough-123");
  vi.stubEnv("EMAIL_FROM", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
/** What a reader sees: the body's text, without the hidden preview line. */
const seen = (html: string) => decode(html.replace(/<head>[\s\S]*?<\/head>/, "").replace(/<div style="display:none[\s\S]*?<\/div>/, "")
  .replace(/<br>|<\/(p|h1|h2|li|td|tr|ul|table)>/g, " ").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ");
const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => decode(m[1]!));

describe("every email in the layout", () => {
  it("has a sample of every kind that is emailed", () => {
    const have = new Set(emailSamples().map((s) => s.kind));
    const emailed = (Object.keys(KINDS) as Kind[]).filter((k) => !bellOnly(k));
    expect(emailed.filter((k) => !have.has(k))).toEqual([]);
  });

  it("shows every line of its text: each sentence as written, each link as its own address or its label linked", () => {
    for (const { name, mail } of emailSamples()) {
      const html = emailHtml(mail);
      const text = seen(html);
      const links = hrefs(html);
      for (const raw of mail.text.split("\n").map((l) => l.trim()).filter(Boolean)) {
        const line = raw.replace(/^(- |— )/, "");
        const labelled = /^(.+?):\s+(https?:\/\/\S+)$/.exec(line);
        if (labelled) {
          expect(links, `${name}: ${line}`).toContain(labelled[2]);
          expect(text, `${name}: ${line}`).toContain(flat(labelled[1]!));
        } else if (/^https?:\/\/\S+$/.test(line)) {
          expect(links, `${name}: ${line}`).toContain(line);
        } else {
          expect(text, `${name}: ${line}`).toContain(flat(line));
        }
      }
      expect(text, name).toContain(flat(mail.look?.reply ? "Questions?" : mail.subject));
    }
  });

  it("fetches nothing and runs nothing: its one image is the inline logo, no script, no remote style or font", () => {
    for (const { name, mail } of emailSamples()) {
      const html = emailHtml(mail);
      expect([...html.matchAll(/\bsrc="([^"]+)"/g)].map((m) => m[1]), name).toEqual(["cid:twc-logo"]);
      expect(html, name).not.toMatch(/<script|<link|@import|url\(|<iframe|<form/i);
      expect(html, name).toMatch(/alt="The Women’s Collective"/);
    }
  });

  it("puts a constellation address's own logo, at the club logo's size, in the header of what it sends, and nothing else changes (TWCN-27)", () => {
    const letter = emailSamples().find((s) => s.name === "mail.reply")!.mail;
    const from = (sender: string) => emailHtml({ ...letter, contact: sender, sender });
    const queens = from("queens@thewomenscollective.club");
    expect([...queens.matchAll(/\bsrc="([^"]+)"/g)].map((m) => m[1])).toEqual(["cid:twc-logo-wq"]);
    expect(queens).toContain('width="168" height="88" alt="The Women’s Collective — Western Queens"');
    expect(queens.replace("cid:twc-logo-wq", "cid:twc-logo").replace(" — Western Queens", "").replaceAll("queens@", "hello@")).toBe(from("hello@thewomenscollective.club"));
    expect(emailHtml(letter, { logoSrc: "data:image/png;base64,AA" })).toContain('src="data:image/png;base64,AA"');
  });

  it("keeps the one-click unsubscribe and settings links of an optional mail, in its footer, and none in a required one", () => {
    for (const { name, kind, mail } of emailSamples()) {
      const html = emailHtml(mail);
      const optional = /\/unsubscribe#t=/.test(mail.text);
      expect(hrefs(html).some((h) => h.startsWith("https://club.test/unsubscribe#t=")), name).toBe(optional);
      if (optional) expect(seen(html), name).toContain("Choose what we email you");
      if (kind && isRequired(kind)) expect(optional, name).toBe(false);
    }
  });

  it("has at most one button, none in a summary or a reply, and a 44px pill with its own words", () => {
    for (const { name, mail } of emailSamples()) {
      const buttons = emailHtml(mail).match(/class="btn-a"/g) ?? [];
      expect(buttons.length, name).toBeLessThanOrEqual(1);
      if (name === "summary.daily" || name === "mail.reply") expect(buttons, name).toEqual([]);
    }
    const reply = emailSamples().find((s) => s.name === "feed.reply")!.mail;
    expect(emailHtml(reply)).toMatch(/padding:13px 26px;[^"]*line-height:18px[^"]*">Read it on the feed<\/a>/);
    const confirm = emailSamples().find((s) => s.name === "account.confirm_email")!.mail;
    expect(emailHtml(confirm)).toMatch(/href="https:\/\/club.test\/confirm-email#token=sample" class="btn-a"[^>]*>Confirm your email<\/a>/);
  });

  it("keeps a clause a linked phrase, never a two-line pill on a phone: a button's label is short (TWCN-21 EML-2)", () => {
    for (const { name, mail } of emailSamples()) {
      const label = /class="btn-a"[^>]*>([^<]*)<\/a>/.exec(emailHtml(mail))?.[1];
      if (label !== undefined) expect(decode(label).length, `${name}: ${label}`).toBeLessThanOrEqual(BUTTON_MAX);
    }
    const clauses = {
      "event.rsvp_confirmation": "To change your answer, open your link",
      "headshot.requested": "We'll confirm the time on your account",
      "admin.spotlight": "Read it in the Spotlight answers card",
      "admin.spot_open": "Add the first in line from the event's page",
    };
    for (const [name, clause] of Object.entries(clauses)) {
      const html = emailHtml(emailSamples().find((s) => s.name === name)!.mail);
      expect(html, name).not.toContain('class="btn-a"');
      expect(decode(html), name).toMatch(new RegExp(`class="lnk"[^>]*>${clause.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</a>`));
    }
  });

  it("gives the one action of an invitation, a price reconfirmation, a failed payment and an application its labelled pill (TWCN-21 EML-3)", () => {
    const pills = {
      "guest.invitation": ["https://club.test/guest#token=sample", "Accept the invitation"],
      "payment.reconfirm": ["https://club.test/pay#t=sample", "Save your card"],
      "payment.failed": ["https://club.test/account", "Update your card"],
      "application.received": ["https://club.test/auth?mode=signup", "Create your login"],
    };
    for (const [name, [href, label]] of Object.entries(pills)) {
      const html = emailHtml(emailSamples().find((s) => s.name === name)!.mail);
      expect(html.match(/class="btn-a"/g), name).toHaveLength(1);
      expect(decode(html), name).toContain(`href="${href}" class="btn-a"`);
      expect(html, name).toMatch(new RegExp(`class="btn-a"[^>]*>${label}</a>`));
    }
  });

  it("lets an address move to its own line before it breaks, and never breaks one mid-word where it had room (TWCN-21 EML-1)", () => {
    for (const { name, mail } of emailSamples()) {
      const html = emailHtml(mail);
      expect(html, name).not.toContain("break-all");
      for (const m of html.matchAll(/<a [^>]*style="([^"]*)"[^>]*>https?:\/\/[^<]*<\/a>/g)) expect(m[1], name).toContain("overflow-wrap:anywhere;word-break:break-word;");
    }
  });

  it("makes every link that stands alone on its line a 44px tap target: a paragraph's, a list item's and the footer's (TWCN-21 EML-4)", () => {
    const tap = "display:inline-block;padding:12px 0;";
    let seenFooter = 0;
    for (const { name, mail } of emailSamples()) {
      const html = emailHtml(mail);
      for (const m of html.matchAll(/<(p|li) [^>]*>(<a [^>]*class="lnk"[^>]*>[^<]*<\/a>)<\/\1>/g)) expect(m[2], name).toContain(tap);
      for (const m of html.matchAll(/<p class="muted" style="([^"]*)"><a [^>]*style="([^"]*)"/g)) {
        expect(m[2], name).toContain(tap);
        expect(m[1], name).toMatch(/^margin:0;/);
        seenFooter++;
      }
    }
    expect(seenFooter).toBeGreaterThan(0);
  });

  it("draws a person's initials, never her portrait, and the group's name otherwise", () => {
    const coffee = emailSamples().find((s) => s.name === "message.coffee")!.mail;
    expect(emailHtml(coffee)).toMatch(/class="badge"[^>]*>BR<\/td>/);
    expect(emailHtml(coffee)).not.toMatch(/\/media\//);
    const reminder = emailSamples().find((s) => s.name === "event.reminder")!.mail;
    expect(emailHtml(reminder)).toMatch(/class="flag"[^>]*>Events<\/span>/);
  });

  it("escapes what it is given and keeps a dark mode, a preview line and a 600px column", () => {
    const html = emailHtml({ to: "a@x.test", subject: "<b>Hi</b> & bye", text: "Hi Ana,\n\nA <script>alert(1)</script> line.\n\nThe Women's Collective", look: { person: "<i>Bea</i>" } });
    expect(html).not.toMatch(/<script>|<b>Hi|<i>Bea/);
    expect(html).toContain("&lt;b&gt;Hi&lt;/b&gt; &amp; bye");
    expect(html).toContain("@media (prefers-color-scheme: dark)");
    expect(html).toContain("max-width:600px");
    expect(html).toMatch(/aria-hidden="true">A &lt;script&gt;alert\(1\)&lt;\/script&gt; line\./);
  });

  it("makes a button or a labelled link only of the site's own addresses; a visitor's address shows as itself", () => {
    const text = "Hi,\n\nVisit my site: https://evil.example/login\n\nhttps://evil.example/bare\n\nRead it: https://club.test/feed\n\nThe Women's Collective";
    const html = emailHtml({ to: "a@b.test", subject: "S", text, look: { button: "Open" } });
    expect(html.match(/class="btn-a"/g)).toHaveLength(1);
    expect(html).toContain('href="https://club.test/feed" class="btn-a"');
    expect(html).toContain('Visit my site: <a href="https://evil.example/login"');
    expect(html).toContain('>https://evil.example/login</a>');
    expect(html).toContain('>https://evil.example/bare</a>');
    expect(html).not.toMatch(/href="https:\/\/evil\.example[^"]*" class="btn-a"/);
  });

  it("links an address without the quote or sentence around it, and keeps a parenthesis the address opened", () => {
    const html = emailHtml({ to: "a@b.test", subject: "S", text: "Her note: “Pick a time at https://example.org/appointments”\nSee https://en.wikipedia.org/wiki/Astoria_(Queens) and (https://example.org/x).\nAlso https://example.org/it's." });
    expect(html).toContain('href="https://example.org/appointments"');
    expect(html).toContain("</a>”");
    expect(html).toContain('href="https://en.wikipedia.org/wiki/Astoria_(Queens)"');
    expect(html).toContain('href="https://example.org/x"');
    expect(html).toContain("</a>).");
    expect(html).toContain('href="https://example.org/it&#39;s"');
    const letter = emailHtml({ to: "a@b.test", subject: "S", text: "Open “\nhttps://club.test/events/supper-club”", look: { reply: true } });
    expect(letter).toContain('href="https://club.test/events/supper-club"');
    expect(letter).toContain("</a>”");
  });

  it("reads back only the look's own fields, and renders a mail with none (a row from before 0072) plainly", () => {
    expect(readLook('{"kind":"feed.reply","person":"Bea","extra":1}')).toEqual({ kind: "feed.reply", person: "Bea" });
    expect(readLook('{"kind":"admin.application","constellation":"nb"}')).toEqual({ kind: "admin.application", constellation: "nb" });
    expect(readLook('{"kind":"admin.application","constellation":"mars"}')).toEqual({ kind: "admin.application" });
    expect(readLook('{"kind":"no.such"}')).toBeUndefined();
    expect(readLook("not json")).toBeUndefined();
    expect(readLook(null)).toBeUndefined();
    const plain = emailHtml({ to: "a@x.test", subject: "Hello", text: "Hi Ana,\n\nRead it: https://club.test/feed\n" });
    expect(plain).not.toMatch(/class="(badge|flag)"/);
    expect(plain).toContain(">Read it</a>");
    expect(parseText("Hi,\n\nTo stop emails like this (Replies), turn them off in one click: https://club.test/unsubscribe#t=x").footer).toHaveLength(1);
  });

  it("grounds a constellation notice in its own colour, with ink footer text, and leaves the others on the Programme ground", () => {
    const { mail } = emailSamples().find((s) => s.name === "admin.application")!;
    const colours = { nb: "#63d873", wq: "#a685e2", sb: "#4fa6de", uptown: "#f8de6e", downtown: "#ec4a43" } as const;
    for (const [constellation, colour] of Object.entries(colours)) {
      const html = emailHtml({ ...mail, look: { kind: "admin.application", constellation: constellation as keyof typeof colours } });
      expect(html).toContain(`<body class="bg" style="margin:0;padding:0;background:${colour}">`);
      expect(html).toContain(`bgcolor="${colour}" style="background:${colour}"`);
      expect(html).toMatch(/class="muted" style="[^"]*color:#151414[^"]*">This email was sent to/);
    }
    const plain = emailHtml({ ...mail, look: { kind: "admin.application" } });
    expect(plain).toContain("background:#f1f4f8");
    expect(plain).toMatch(/class="muted" style="[^"]*color:#525a66[^"]*">This email was sent to/);
  });
});

describe("sending in the layout", () => {
  it("sends the decline email's approved text byte for byte, beside its HTML", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true })));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("CF_EMAIL_ACCOUNT_ID", "acct");
    vi.stubEnv("CF_EMAIL_API_TOKEN", "token");
    const text = declineText("Ana Lima", "https://club.test/contact");
    await sendEmail({ to: "ana@x.test", subject: DECLINE_SUBJECT, text, look: { kind: "decision.decline" } });
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string) as { text: string; subject: string; html: string };
    expect(Buffer.from(body.text).equals(Buffer.from(text))).toBe(true);
    expect(body.subject).toBe(DECLINE_SUBJECT);
    expect(seen(body.html)).toContain("We read every application, and we aren’t able to offer you a membership.");
  });

  it("stores a mail's look in the outbox and hands it to the sender; a row without one sends with none", async () => {
    const db = openDb(":memory:");
    const sent: Email[] = [];
    enqueueEmail(db, { to: "a@x.test", subject: "S", text: "T", look: { kind: "feed.reply", person: "Bea" } });
    db.prepare("insert into outbox (kind, recipient, subject, body, next_at, created_at, updated_at) values ('email', 'b@x.test', 'Old', 'Old text', 0, 0, 0)").run();
    expect(db.prepare("select look from outbox order by id").all().map((r) => (r as { look: string | null }).look)).toEqual(['{"kind":"feed.reply","person":"Bea"}', null]);
    await runOutbox(db, { send: async (m) => (sent.push(m), { sent: true }), now: () => Date.now(), production: true });
    const by = (subject: string) => sent.find((m) => m.subject === subject)!;
    expect(by("S").look).toEqual({ kind: "feed.reply", person: "Bea" });
    expect("look" in by("Old")).toBe(false);
    expect(emailHtml(by("Old"))).toContain("Old text");
  });

  it("keeps a valid logo: a PNG", () => {
    expect(Buffer.from(EMAIL_LOGO_PNG_BASE64, "base64").subarray(1, 4).toString()).toBe("PNG");
  });
});
