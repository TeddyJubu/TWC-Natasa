// The one mapping from a club address to the name it sends under (TWCN-25) and the colour its mark wears (TWCN-27).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CLUB_NAME, CONSTELLATION_SENDERS, senderConstellation, senderName, shortAddress } from "./senders";

describe("senderName", () => {
  it("is the club's name for info@, support@, hello@ and any address it doesn't know", () => {
    for (const a of ["info@thewomenscollective.club", "SUPPORT@thewomenscollective.club", "hello@thewomenscollective.club", "press@thewomenscollective.club"]) {
      expect(senderName(a)).toBe(CLUB_NAME);
    }
    expect(CLUB_NAME).toBe("The Women's Collective");
  });

  it("names the constellation for each constellation address, as the site names them", () => {
    expect(senderName("northbrooklyn@thewomenscollective.club")).toBe("The Women's Collective — North Brooklyn");
    expect(senderName("Queens@thewomenscollective.club")).toBe("The Women's Collective — Western Queens");
    expect(senderName("brownstone@thewomenscollective.club")).toBe("The Women's Collective — Brownstone Brooklyn");
    expect(senderName("uptown@thewomenscollective.club")).toBe("The Women's Collective — Uptown Manhattan");
    expect(senderName("downtown@thewomenscollective.club")).toBe("The Women's Collective — Downtown Manhattan");
    expect(senderName("constructor@thewomenscollective.club")).toBe(CLUB_NAME);
  });
});

describe("shortAddress", () => {
  it("drops the domain only when every address shares it", () => {
    expect(shortAddress("northbrooklyn@thewomenscollective.club", ["info@thewomenscollective.club", "northbrooklyn@thewomenscollective.club"])).toBe("northbrooklyn@");
    expect(shortAddress("info@club.test", ["info@club.test", "info@other.test"])).toBe("info@club.test");
  });
});

describe("senderConstellation", () => {
  it("gives each constellation address its constellation, and info@, support@, hello@ and any other none (the club's mark)", () => {
    expect(senderConstellation("northbrooklyn@thewomenscollective.club")?.con).toBe("nb");
    expect(senderConstellation(" Queens@thewomenscollective.club")?.con).toBe("wq");
    expect(senderConstellation("brownstone@thewomenscollective.club")?.con).toBe("sb");
    expect(senderConstellation("uptown@thewomenscollective.club")?.con).toBe("uptown");
    expect(senderConstellation("downtown@thewomenscollective.club")?.con).toBe("downtown");
    for (const a of ["info@thewomenscollective.club", "support@thewomenscollective.club", "hello@thewomenscollective.club", "constructor@x.test", "", undefined]) {
      expect(senderConstellation(a)).toBeUndefined();
    }
  });

  it("colours each constellation as the site does: the token [data-con] gives --con, read from the stylesheets", () => {
    const tokens = Object.fromEntries([...readFileSync("src/styles.css", "utf8").matchAll(/--(color-sb-[\w-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1]!, m[2]!.toLowerCase()]));
    const con = Object.fromEntries([...readFileSync("src/app/twc-lexicon.css", "utf8").matchAll(/\[data-con="([\w-]+)"\]\s*\{\s*--con:\s*var\(--([\w-]+)\)/g)].map((m) => [m[1]!, m[2]!]));
    expect(CONSTELLATION_SENDERS.map(([, c]) => c.con).sort()).toEqual(Object.keys(con).sort());
    for (const [local, c] of CONSTELLATION_SENDERS) expect(c.colour, local).toBe(tokens[con[c.con]!]);
  });
});
