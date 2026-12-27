// What a post's words hold (text.ts): the page draws it and the server searches by it, so both read it here.
import { describe, expect, it } from "vitest";
import { mentionAt, mentionPattern, opening, piecesOf, shortLink, tagSearched, tagsIn } from "./text";

const kinds = (body: string, names: string[] = []) => piecesOf(body, names.map((name) => ({ name }))).filter((p) => p.kind !== "text").map((p) => `${p.kind}:${p.text}`);

describe("the pieces of a post", () => {
  it("finds addresses, tags and named members, and gives the words back whole", () => {
    const body = "Hi @Ana Maria, see https://a.example/x?y=1. #PopUp (www.b.example/z_(1))\n@Ana too";
    expect(kinds(body, ["Ana", "Ana Maria"])).toEqual(["mention:@Ana Maria", "link:https://a.example/x?y=1", "tag:#PopUp", "link:www.b.example/z_(1)", "mention:@Ana"]);
    expect(piecesOf(body, [{ name: "Ana" }, { name: "Ana Maria" }]).map((p) => p.text).join("")).toBe(body);
  });
  it("links only http and https, and never an address with a password in it", () => {
    expect(kinds("javascript:alert(1) data:text/html,x https://good.example@evil.example/ http://localhost")).toEqual([]);
  });
  it("leaves alone a number, a tag inside a word or address, an email, and a name nobody picked", () => {
    expect(kinds("#1 a#b https://a.example/#top ana@b.example @Bea")).toEqual(["link:https://a.example/#top"]);
    expect(kinds("@Anabel", ["Ana"])).toEqual([]);
  });
  it("reads names with marks in them as they are, never as a pattern", () => {
    expect(kinds("@Zoë O’Neil (she.her) and @A.B", ["Zoë O’Neil (she.her)", "A.B"])).toEqual(["mention:@Zoë O’Neil (she.her)", "mention:@A.B"]);
    expect(mentionPattern([""])).toBeNull();
  });
});

describe("tags", () => {
  it("are one tag in any case, once each", () => {
    expect(tagsIn("#PopUp #popup #été2026 #2026")).toEqual(["popup", "été2026"]);
    expect([tagSearched(" #PopUp "), tagSearched("popup"), tagSearched("#a b")]).toEqual(["popup", null, null]);
  });
});

describe("typing a name", () => {
  it("is what stands between the @ and the caret", () => {
    expect(mentionAt("Hi @Ana Ma", 10)).toEqual({ from: 3, query: "Ana Ma" });
    expect(mentionAt("Hi @", 4)).toEqual({ from: 3, query: "" });
    expect(mentionAt("ana@b", 5)).toBeNull();
    expect(mentionAt("@Ana, hi", 8)).toBeNull();
  });
});

it("shortens an address and folds a long post between words, never for a line or two", () => {
  expect(shortLink("https://www.a.example/")).toBe("a.example");
  expect(shortLink(`https://a.example/${"x".repeat(80)}`)).toHaveLength(38);
  expect(opening("short")).toBeNull();
  expect(opening("word ".repeat(160).trim())).toBeNull();
  const start = opening("word ".repeat(400))!;
  expect(start.length).toBeLessThanOrEqual(700);
  expect(start.endsWith("word")).toBe(true);
  expect(opening(Array.from({ length: 30 }, (_, i) => `${i}`).join("\n"))!.split("\n")).toHaveLength(14);
});
