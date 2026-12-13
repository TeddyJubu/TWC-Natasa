// Admin Mail's text and copies (design TWCN-17 §1, §6): the club rule, text only from any mail, and the Sent copy.
import { describe, expect, it } from "vitest";
import { addressesIn, clubQuery, headerMap, isClubMail, searchWords } from "./club";
import { attachmentsOf, encodeWord, htmlToText, mailbox, rawCopy, textOf } from "./mime";
import { senderName } from "./senders";

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const CLUB = ["info@club.test", "support@club.test"];

describe("the club rule", () => {
  const h = (headers: Record<string, string>) => headerMap(Object.entries(headers).map(([name, value]) => ({ name, value })));

  it("is club mail with a club address in From, To, Cc or a forwarding header, and not for one in the subject", () => {
    expect(isClubMail(h({ To: "Club <INFO@club.test>" }), CLUB)).toBe(true);
    expect(isClubMail(h({ From: "support@club.test", To: "maya@x.test" }), CLUB)).toBe(true);
    expect(isClubMail(h({ To: "me@gmail.test", Cc: "a@x.test, support@club.test" }), CLUB)).toBe(true);
    expect(isClubMail(h({ To: "me@gmail.test", "Delivered-To": "me@gmail.test", "X-Forwarded-To": "info@club.test" }), CLUB)).toBe(true);
    expect(isClubMail(h({ To: "me@gmail.test", Subject: "info@club.test", "Reply-To": "info@club.test" }), CLUB)).toBe(false);
    expect(isClubMail(h({ To: "xinfo@club.test.evil" }), CLUB)).toBe(false);
    expect(addressesIn("Maya <maya@x.test>, \"a, b\" <B@Y.test>")).toEqual(["maya@x.test", "b@y.test"]);
  });

  it("builds Gmail's query itself and passes an admin's search as quoted words only", () => {
    expect(clubQuery(CLUB)).toBe("{to:info@club.test cc:info@club.test from:info@club.test deliveredto:info@club.test to:support@club.test cc:support@club.test from:support@club.test deliveredto:support@club.test}");
    expect(searchWords(`maya "} OR in:anywhere (x)\\`)).toBe(`"maya" "OR" "in:anywhere" "x"`);
    expect(searchWords("   ")).toBe("");
  });
});

describe("text only", () => {
  it("takes the plain part, in its charset", () => {
    const payload = { mimeType: "multipart/alternative", parts: [
      { partId: "0", mimeType: "text/plain", headers: [{ name: "Content-Type", value: "text/plain; charset=\"iso-8859-1\"" }], body: { data: Buffer.from([0x63, 0x61, 0x66, 0xe9]).toString("base64url") } },
      { partId: "1", mimeType: "text/html", body: { data: b64("<p>caf&eacute;</p>") } },
    ] };
    expect(textOf(payload)).toBe("café");
  });

  it("turns HTML into text, dropping every tag, script, style and image", () => {
    expect(htmlToText(`<html><head><style>p{}</style></head><body><p>One<br>Two</p><img src="https://t.example/x.gif"><script>steal()</script><div>&lt;b&gt; &#233; &#x1F600; &nbsp;end</div></body></html>`))
      .toBe("One\nTwo\n<b> é 😀  end");
    expect(textOf({ mimeType: "text/html", body: { data: b64("<a href=\"https://x\">link</a>") } })).toBe("link");
    expect(textOf({ mimeType: "image/png", body: { attachmentId: "a" } })).toBeNull();
  });

  it("lists attachments by part, and never takes an attached text file for the message", () => {
    const payload = { mimeType: "multipart/mixed", parts: [
      { partId: "0", mimeType: "text/plain", filename: "notes.txt", body: { data: b64("not the message"), size: 15 } },
      { partId: "1", mimeType: "text/html", body: { data: b64("<p>the message</p>") } },
      { partId: "2", mimeType: "application/pdf", filename: "cv.pdf", body: { attachmentId: "x", size: 1234 } },
    ] };
    expect(textOf(payload)).toBe("the message");
    expect(attachmentsOf(payload)).toEqual([{ part: "0", name: "notes.txt", size: 15, type: "text/plain" }, { part: "2", name: "cv.pdf", size: 1234, type: "application/pdf" }]);
  });
});

describe("the Sent copy", () => {
  it("is RFC 822 in UTF-8, its headers encoded and kept on one line", () => {
    expect(encodeWord("Plain")).toBe("Plain");
    expect(encodeWord("Re: Nataša\r\nBcc: x@y")).toBe(`=?UTF-8?B?${Buffer.from("Re: Nataša Bcc: x@y").toString("base64")}?=`);
    const raw = Buffer.from(rawCopy({ from: "TWC <info@club.test>", to: "maya@x.test", subject: "Re: Joining", text: "Hi ✨", date: new Date("2026-12-08T12:00:00Z"), messageId: "<m@club.test>", inReplyTo: "<a@x>", references: "<p@x> <a@x>" }), "base64url").toString("utf8");
    expect(raw).toBe([
      "From: TWC <info@club.test>", "To: maya@x.test", "Subject: Re: Joining", "Date: Tue, 08 Dec 2026 12:00:00 +0000", "Message-ID: <m@club.test>",
      "In-Reply-To: <a@x>", "References: <p@x> <a@x>", "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "",
      Buffer.from("Hi ✨").toString("base64"),
    ].join("\r\n"));
  });

  it("carries a Cc and, for a forward, each file as an attachment part of a multipart/mixed message", () => {
    const raw = Buffer.from(rawCopy({
      from: "TWC <info@club.test>", to: "lena@x.test, mo@y.test", cc: "kit@z.test", subject: "Fwd: CV", text: "FYI", date: new Date("2026-12-08T12:00:00Z"), messageId: "<f@club.test>",
      files: [{ name: "cv \"final\".pdf", type: "application/pdf", data: Buffer.from("%PDF-1") }],
    }), "base64url").toString("utf8");
    expect(raw).toContain("To: lena@x.test, mo@y.test\r\nCc: kit@z.test\r\nSubject: Fwd: CV\r\n");
    expect(raw).toContain('Content-Type: multipart/mixed; boundary="twc-fclubtest"\r\n');
    expect(raw).toContain(`--twc-fclubtest\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from("FYI").toString("base64")}`);
    expect(raw).toContain(`Content-Disposition: attachment; filename="cv _final_.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from("%PDF-1").toString("base64")}`);
    expect(raw.endsWith("--twc-fclubtest--\r\n")).toBe(true);
  });

  it("writes a sender's name plain, quoted or as RFC 2047 by what it holds, the address always bare (TWCN-25)", () => {
    expect(mailbox("The Women's Collective", "info@club.test")).toBe("The Women's Collective <info@club.test>");
    expect(mailbox("Club, \"NY\"", "info@club.test")).toBe('"Club, \\"NY\\"" <info@club.test>');
    expect(mailbox("The Women's Collective — North Brooklyn", "nb@club.test")).toBe(`=?UTF-8?B?${Buffer.from("The Women's Collective — North Brooklyn").toString("base64")}?= <nb@club.test>`);
    expect(mailbox(" ", "info@club.test")).toBe("info@club.test");
    const raw = Buffer.from(rawCopy({ from: "nb@club.test", fromName: "TWC — NB", to: "maya@x.test", subject: "Hi", text: "Hi", date: new Date("2026-12-08T12:00:00Z"), messageId: "<m@club.test>" }), "base64url").toString("utf8");
    expect(raw.startsWith(`From: =?UTF-8?B?${Buffer.from("TWC — NB").toString("base64")}?= <nb@club.test>\r\nTo: maya@x.test\r\n`)).toBe(true);
  });

  it("splits a long name into encoded words of at most 75 characters, cut between characters, that decode to it (TWCN-25)", () => {
    const decode = (words: string) => words.split("\r\n ").map((w) => Buffer.from(/^=\?UTF-8\?B\?(.*)\?=$/.exec(w)![1]!, "base64").toString("utf8")).join("");
    for (const name of [senderName("brownstone@thewomenscollective.club"), "Nataša ".repeat(20).trim(), "😀".repeat(30)]) {
      const words = encodeWord(name);
      for (const word of words.split("\r\n ")) expect(word.length, word).toBeLessThanOrEqual(75);
      expect(decode(words)).toBe(name);
    }
    expect(encodeWord(senderName("brownstone@thewomenscollective.club")).split("\r\n ")).toHaveLength(2);
    const from = mailbox(senderName("brownstone@thewomenscollective.club"), "brownstone@thewomenscollective.club");
    expect(decode(from.replace(/ <[^>]+>$/, ""))).toBe("The Women's Collective — Brownstone Brooklyn");
    // A 300-character subject of three-byte characters: folded, so every line of the Sent copy stays short.
    const subject = "会".repeat(300);
    const raw = Buffer.from(rawCopy({ from: "nb@club.test", to: "maya@x.test", subject, text: "Hi", date: new Date("2026-12-08T12:00:00Z"), messageId: "<m@club.test>" }), "base64url").toString("utf8");
    const head = raw.slice(0, raw.indexOf("\r\n\r\n"));
    for (const line of head.split("\r\n")) expect(line.length, line).toBeLessThanOrEqual(81);
    const folded = /^Subject: (.*(?:\r\n .*)*)$/m.exec(head)![1]!;
    expect(decode(folded)).toBe(subject);
  });
});
