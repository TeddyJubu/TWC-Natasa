// The one mapping from a club address to the name it sends under (TWCN-25).
import { describe, expect, it } from "vitest";
import { CLUB_NAME, senderName, shortAddress } from "./senders";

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
