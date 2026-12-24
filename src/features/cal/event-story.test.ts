import { describe, expect, it } from "vitest";
import { eventHeadline, eventStory, fitsOneLine, placeLines, type EventStory } from "./event-story";

const BOOK_CLUB = `A Tree Grows in Brooklyn (1943) by Betty Smith

Our first Book Club of 2027 pays tribute to Betty Smith (1896–1972), an American novelist and playwright who grew up in Williamsburg. Raised in a working-class family, she transformed her childhood experiences into one of the great American novels of the 20th century, exploring womanhood, ambition, resilience and the transformative power of education.

As the North Brooklyn Women’s Collective, we are curious about the women who walked these very streets before us, the lives they led, and the cultural legacy they left behind. Through literature, we hope to deepen our understanding of the place we call home and grow intellectually and culturally together.

Monday, January 25, 2027 | 6 PM
Williamsburg, near 702 Grand Street, where Betty Smith spent part of her childhood. Exact venue to be confirmed.

Complimentary for members | $15 for non-members

Join the North Brooklyn Women’s Collective
A community of women who live and work in North Brooklyn.

Become a member at https://thewomenscollective.club`;

const COFFEE = `January Coffee Meetup

We’re starting the new year in a different corner of Western Queens. Astoria, you’re up next! ☕️

Come prepared to explore:

• What worked for you in 2026 and what didn’t
• What you’d like to accomplish in 2027

Looking forward to starting the year together!`;

const words = (s: EventStory) =>
  [s.caption, s.lead, ...[...s.body, ...s.more].flatMap((b) => [b.title, b.text])].filter(Boolean).join(" ").replace(/\s+/g, " ");

describe("eventStory", () => {
  it("sets a long description: caption, opening sentence, the story beside the poster, the details under it", () => {
    const s = eventStory(BOOK_CLUB);
    expect(s.caption).toBe("A Tree Grows in Brooklyn (1943) by Betty Smith");
    expect(s.lead).toMatch(/^Our first Book Club .* grew up in Williamsburg\.$/);
    expect(s.body.map((b) => b.text.slice(0, 9))).toEqual(["Raised in", "As the No"]);
    expect(s.more.map((b) => b.title)).toEqual(["Monday, January 25, 2027 | 6 PM", undefined, "Join the North Brooklyn Women’s Collective", undefined]);
  });

  it("keeps every word, in order", () => {
    for (const text of [BOOK_CLUB, COFFEE, "One line.", "Two\nlines", "x ".repeat(2000).trim()]) expect(words(eventStory(text))).toBe(text.replace(/\s+/g, " "));
  });

  it("keeps a list and a short ending beside the poster, with nothing left over", () => {
    const s = eventStory(COFFEE);
    expect(s.caption).toBe("January Coffee Meetup");
    expect(s.lead).toMatch(/^We’re starting/);
    expect(s.body[1].text).toContain("\n• What you’d like");
    expect(s.more).toEqual([]);
  });

  it("a short description is the lead alone, and none is nothing", () => {
    expect(eventStory("Long table.")).toEqual({ lead: "Long table.", body: [], more: [] });
    for (const none of [null, undefined, "", " \n\n "]) expect(eventStory(none)).toEqual({ body: [], more: [] });
  });

  it("an abbreviation doesn't end the opening sentence", () => {
    const s = eventStory(`An art workshop with donations for the women of St. Mary’s and for the Women’s Prison Association. ${"More to come. ".repeat(20)}`);
    expect(s.lead).toMatch(/Prison Association\.$/);
  });
});

describe("the cover's title and place", () => {
  const e = (title: string, location: string | null = null) => ({ title, location });
  it("drops a club's initials only where the line above says the constellation", () => {
    expect(eventHeadline(e("NBWC | January Book Club"))).toBe("January Book Club");
    expect(eventHeadline(e("WQWC: More Than Just Networking"))).toBe("More Than Just Networking");
    expect(eventHeadline(e("NBWC Volleyball Reunion"))).toBe("NBWC Volleyball Reunion");
    expect(eventHeadline(e("Supper club"))).toBe("Supper club");
    expect(eventHeadline(e("NBWC |"))).toBe("NBWC |");
  });
  it("sets a short title across the page and lets a longer or wider one wrap", () => {
    for (const t of ["January Book Club", "Coffee Connection", "Supper club"]) expect(fitsOneLine(t), t).toBe(true);
    for (const t of ["Setting Intentions for 2027 (over coffee)", "Women Who Mentor Women", "MMMMMMMMMMMMMM"]) expect(fitsOneLine(t), t).toBe(false);
  });
  it("puts a place's name over its address, and leaves a neighborhood whole", () => {
    expect(placeLines("Omonia Cafe, 32-20 Broadway, Astoria, Queens")).toEqual(["Omonia Cafe", "32-20 Broadway, Astoria, Queens"]);
    expect(placeLines("Williamsburg, Brooklyn")).toEqual(["Williamsburg, Brooklyn"]);
    expect(placeLines("Online")).toEqual(["Online"]);
  });
});
