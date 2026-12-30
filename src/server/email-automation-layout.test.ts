import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { ARTS, headlineOf, HOODS } from "./email-hoods";
import { STEP_SYMBOLS } from "./email-automation-layout";
import { ART_KEYS } from "@/features/automations/art";
import { emailHtml, readLook, wearsLogo } from "./email-layout";
import { CONSTELLATION_COLOURS } from "@/features/mail/senders";
import { existsSync } from "node:fs";
import { join } from "node:path";

beforeEach(() => { vi.stubEnv("APP_URL", "https://club.test"); vi.stubEnv("EMAIL_FROM", ""); });
afterEach(() => vi.unstubAllEnvs());
const text = "Hi Ana,\n\nYour profile doesn’t have a photo yet.\n\nAdd my photo: https://club.test/account\n\nThe Women’s Collective\n";
const look = (extra = {}) => ({ kind: "automation.email" as const, automation: true as const, ...extra });
const html = (subject: string, l = look()) => emailHtml({ to: "ana@example.test", subject, text, look: l });

it("knows the club's own subjects for a name written with combining marks", () => {
  for (const name of ["प्रिया", "Zoe\u0308"]) {
    expect(headlineOf(`Welcome, ${name}`, (s) => s)?.art).toBe("map-three");
    expect(headlineOf(`See you there, ${name}`, (s) => s)?.art).toBe("you-and-her");
  }
});

describe("the automation emails' designed layout", () => {
  it("draws the banner, the reader's band, headline, picture, button and seal", () => {
    const out = html("Add a photo, so members know it’s you", look({ hood: "wq" }));
    expect(out).toContain("logo-white.png");
    expect(out).toContain(`bgcolor="${CONSTELLATION_COLOURS.wq}"`);
    expect(out).toContain("Nº2");
    expect(out).toContain("LYRA");
    expect(out).toContain("name-western-queens.png");
    expect(out).toContain("<i>you</i>");
    expect(out).toContain("art-your-photo.png");
    expect(out).toContain("seal-western-queens.png");
    expect(out).toMatch(/<a href="https?:\/\/[^"]+\/account"[^>]*>Add my photo<\/a>/);
    expect(out).toContain("Hi Ana,");
  });
  it("wears each of the five constellations' own colour, name and seal", () => {
    for (const [con, hood] of Object.entries(HOODS)) {
      const out = html("Come and meet the other members", look({ hood: con }));
      expect(out).toContain(`bgcolor="${hood.colour}"`);
      expect(out).toContain(hood.number);
      expect(out).toContain(hood.name.toUpperCase());
      expect(out).toContain(hood.nameImage);
      expect(out).toContain(hood.seal);
    }
  });
  it("uses the site's own colours", () => {
    for (const con of Object.keys(HOODS) as (keyof typeof HOODS)[]) expect(HOODS[con].colour).toBe(CONSTELLATION_COLOURS[con]);
  });
  it("gives a reader with no single constellation the black banner, no band, no seal and white behind the picture", () => {
    const out = html("Add a photo, so members know it’s you");
    expect(out).toContain("logo-white.png");
    expect(out).not.toMatch(/seal-/);
    expect(out).not.toMatch(/name-[a-z-]+\.png/);
    expect(out).toContain('bgcolor="#ffffff" style="background:#ffffff;font-size:0');
  });
  it("keeps the words and draws the sign-off once", () => {
    const out = html("Add a photo, so members know it’s you", look({ hood: "nb" }));
    expect(out).toContain("Your profile doesn’t have a photo yet.");
    expect(out.match(/The Women’s <i>Collective<\/i>/g)).toHaveLength(1);
    expect(out).not.toMatch(/<p[^>]*>The Women’s Collective<\/p>/);
  });
  it("keeps the site's unsubscribe link and the contact line", () => {
    const withFooter = `${text}\nStop these emails: https://club.test/unsubscribe#t=abc\n`;
    const out = emailHtml({ to: "ana@example.test", subject: "Hello", text: withFooter, look: look() });
    expect(out).toContain("Stop these emails");
    expect(out).toContain("This email was sent to ana@example.test");
  });
  it("draws any other subject plainly, with the picture its step chose", () => {
    const plain = html("A note from us");
    expect(plain).toContain("A note from us");
    expect(plain).not.toContain("art-");
    expect(html("A note from us", look({ art: "come-along" }))).toContain("art-come-along.png");
  });
  it("escapes what a reader's name puts into the headline", () => {
    const out = html("Welcome, <b>x</b>");
    expect(out).not.toContain("<b>x</b>");
    expect(out).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
  it("drops the sign-off whichever apostrophe it has, alone or ending the last paragraph", () => {
    for (const end of ["The Women's Collective", "See you soon,\nThe Women’s Collective"]) {
      const out = emailHtml({ to: "a@b.test", subject: "Hello", text: `Hi Ana,\n\n${end}\n`, look: look() });
      expect(out.match(/Collective/g)?.length).toBe(2); // the title tag's subject is not it: the layout's own sign-off, and its alt text
      expect(out).not.toMatch(/<br>The Women/);
    }
  });
  it("draws a custom subject that only starts like a designed one plainly", () => {
    const out = html("Welcome, here’s what’s on this week");
    expect(out).not.toContain("art-map-three.png");
    expect(out).not.toContain("<i>Welcome,</i>");
  });
  it("sends no inline logo attachment", () => {
    expect(wearsLogo(look())).toBe(false);
  });
  it("reads its look back, and ignores a hood or art outside an automation", () => {
    expect(readLook({ kind: "automation.email", automation: true, hood: "sb", art: "map-three" })).toEqual({ kind: "automation.email", automation: true, hood: "sb", art: "map-three" });
    expect(readLook({ kind: "automation.email", automation: true, hood: "zz", art: "nope" })).toEqual({ kind: "automation.email", automation: true });
    expect(readLook({ kind: "automation.email", hood: "sb" })).toEqual({ kind: "automation.email" });
  });
  it("has a picture file for every hood and art", () => {
    const files = [...Object.values(HOODS).flatMap((h) => [h.nameImage, h.seal]), ...Object.values(ARTS).map((a) => a.file), ...STEP_SYMBOLS, "logo-white.png", "star-divider.png"];
    for (const f of files) expect(existsSync(join(process.cwd(), "public/email", f)), f).toBe(true);
    expect(Object.keys(ARTS).sort()).toEqual([...ART_KEYS].sort());
  });

  describe("a numbered list of steps and a closing line", () => {
    const welcome = "Hi Ana,\n\nThree small things make it yours:\n\n1. Add your photo. Until you do, members see your initials.\n2. Fill in your Lexicon, your page in the friendship book.\n3. Turn on “Show me in the member directory”, then save.\n\nOpen my profile: https://club.test/account\n\nWe’re so glad you’re here.\n\nThe Women’s Collective\n";
    const out = emailHtml({ to: "ana@example.test", subject: "Your profile is active: three things to do first", text: welcome, look: look({ hood: "nb" }) });
    it("draws each numbered line as a row with its number, a bold opening phrase and its small picture, the words unchanged", () => {
      for (const f of STEP_SYMBOLS) expect(out).toContain(`/email/${f}`);
      expect(out).toMatch(/>1<\/td>/);
      expect(out).toMatch(/>3<\/td>/);
      expect(out).toContain("<b>Add your photo.</b> Until you do, members see your initials.");
      expect(out).toContain("<b>Fill in your Lexicon,</b> your page in the friendship book.");
      expect(out).toContain("<b>Turn on “Show me in the member directory”,</b> then save.");
      expect(out).not.toContain("1. Add your photo");
    });
    it("draws a line that is not a counted list, or has too few lines, as the plain lines it is", () => {
      const plain = (t: string) => emailHtml({ to: "ana@example.test", subject: "Hello", text: `Hi Ana,\n\n${t}\n\nThe Women’s Collective\n`, look: look() });
      expect(plain("1. Only one")).toContain("1. Only one");
      expect(plain("1. One\n3. Three")).toContain("1. One<br>3. Three");
      expect(plain("1. One\n2. Two")).not.toContain("1. One<br>");
      expect(plain("1. One\n2. Two")).not.toContain("symbol-star-map.png");
    });
    it("draws a fourth step without a picture", () => {
      const four = emailHtml({ to: "ana@example.test", subject: "Hello", text: "Hi Ana,\n\n1. A.\n2. B.\n3. C.\n4. Dee, e.\n\nThe Women’s Collective\n", look: look() });
      expect(four.match(/<img src="[^"]*symbol-/g)).toHaveLength(3);
      expect(four).toContain("<b>Dee,</b> e.");
    });
    it("draws a short last sentence of a letter that has said its piece as the large italic closing line, and nothing else", () => {
      expect(out).toMatch(/font-style:italic;font-size:34px[^>]*>We’re so glad you’re here\.<\/p>/);
      const short = emailHtml({ to: "ana@example.test", subject: "Hello", text: "Hi Ana,\n\nThanks for coming.\n\nThe Women’s Collective\n", look: look() });
      expect(short).not.toContain("font-size:34px");
      const placeholder = emailHtml({ to: "ana@example.test", subject: "Hello", text: "Hi Ana,\n\n[Your message]\n\nThe Women’s Collective\n", look: look() });
      expect(placeholder).not.toContain("font-size:34px");
      const long = emailHtml({ to: "ana@example.test", subject: "Hello", text: "Hi Ana,\n\nOne.\n\nTwo.\n\nThis closing sentence is much longer than a closing line may be.\n\nThe Women’s Collective\n", look: look() });
      expect(long).not.toContain("font-size:34px");
    });
  });
});
