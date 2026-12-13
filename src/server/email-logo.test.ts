// The header logos of the mail (TWCN-19, TWCN-27): the club's on the site's own mail and info@, support@ and hello@'s,
// and each constellation address's own, its stars in that constellation's colour.
import { describe, expect, it } from "vitest";
import { CONSTELLATION_SENDERS } from "@/features/mail/senders";
import { constellationLogos, decodePng, hexRgb, starPixels, type Image } from "@/test/email-logo-paint";
import { CONSTELLATION_LOGO_PNG_BASE64 } from "./email-logo-constellations";
import { EMAIL_LOGO, EMAIL_LOGO_PNG_BASE64, emailLogo } from "./email-logo";

const pixel = (image: Image, i: number) => [...image.rgb.subarray(i * 3, i * 3 + 3)];

describe("the constellation logos", () => {
  it("are what scripts/email-logos.ts paints from the club's logo and senders.ts's colours, pixel for pixel", () => {
    // Pixels, not bytes: each runtime's deflate packs the same image its own way.
    const fresh = constellationLogos();
    expect(Object.keys(CONSTELLATION_LOGO_PNG_BASE64)).toEqual(Object.keys(fresh));
    for (const [con, b64] of Object.entries(fresh)) {
      expect(decodePng(Buffer.from(CONSTELLATION_LOGO_PNG_BASE64[con as keyof typeof fresh], "base64")).rgb, con).toEqual(decodePng(Buffer.from(b64, "base64")).rgb);
    }
  });

  it("are the club's logo, same size and wordmark, with its three stars in each constellation's colour, each under 10 KB", () => {
    const club = decodePng(Buffer.from(EMAIL_LOGO_PNG_BASE64, "base64"));
    const stars = starPixels(club);
    // Full coverage: the stars' and letters' solid insides, where the club's logo is white.
    const solid = [...club.rgb.keys()].filter((k) => k % 3 === 0 && club.rgb[k] === 255 && club.rgb[k + 1] === 255 && club.rgb[k + 2] === 255).map((k) => k / 3);
    expect(solid.filter((i) => stars[i]).length).toBeGreaterThan(500);
    expect(solid.filter((i) => !stars[i]).length).toBeGreaterThan(500);
    for (const [local, c] of CONSTELLATION_SENDERS) {
      const png = Buffer.from(CONSTELLATION_LOGO_PNG_BASE64[c.con], "base64");
      expect(png.length, local).toBeLessThanOrEqual(10_000);
      const image = decodePng(png);
      expect([image.width, image.height], local).toEqual([EMAIL_LOGO.width * 2, EMAIL_LOGO.height * 2]);
      const colour = hexRgb(c.colour);
      const wrong = solid.filter((i) => pixel(image, i).some((v, ch) => v !== (stars[i] ? colour[ch] : 255)));
      expect(wrong.length, local).toBe(0);
      // The ink ground stays the ink ground, and no pixel moves further than a smoothing step's worth from the club's.
      expect(pixel(image, 335 * 1), local).toEqual([0x15, 0x14, 0x14]);
      let furthest = 0;
      for (let i = 0; i < image.width * image.height; i++) {
        if (stars[i]) continue;
        for (let ch = 0; ch < 3; ch++) furthest = Math.max(furthest, Math.abs(image.rgb[i * 3 + ch]! - club.rgb[i * 3 + ch]!));
      }
      expect(furthest, local).toBeLessThanOrEqual(3);
    }
  });
});

describe("emailLogo", () => {
  it("is the club's logo for the site's own mail and for info@, support@, hello@ and any other address", () => {
    for (const from of [undefined, "info@thewomenscollective.club", "support@thewomenscollective.club", "hello@thewomenscollective.club", "press@x.test"]) {
      expect(emailLogo(from)).toEqual({ ...EMAIL_LOGO, alt: "The Women’s Collective", base64: EMAIL_LOGO_PNG_BASE64 });
    }
  });

  it("is a constellation address's own logo, under its own content id and file name, named for its constellation", () => {
    expect(emailLogo("Northbrooklyn@thewomenscollective.club")).toEqual({
      ...EMAIL_LOGO, cid: "twc-logo-nb", filename: "the-womens-collective-north-brooklyn.png", alt: "The Women’s Collective — North Brooklyn", base64: CONSTELLATION_LOGO_PNG_BASE64.nb,
    });
    expect(CONSTELLATION_SENDERS.map(([local]) => emailLogo(`${local}@thewomenscollective.club`).filename)).toEqual([
      "the-womens-collective-north-brooklyn.png", "the-womens-collective-western-queens.png", "the-womens-collective-brownstone-brooklyn.png",
      "the-womens-collective-uptown-manhattan.png", "the-womens-collective-downtown-manhattan.png",
    ]);
    expect(new Set(CONSTELLATION_SENDERS.map(([local]) => emailLogo(`${local}@x.test`).cid)).size).toBe(5);
  });
});
