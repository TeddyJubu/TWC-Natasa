import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { encodeQr, qrPath, qrPenalty } from "./qr";

// Golden values from an independent implementation, Project Nayuki's Python qrcodegen 1.8.0:
// QrCode.encode_segments([QrSegment.make_bytes(text.encode())], Ecc.MEDIUM, mask=m, boostecl=False); each is the first 16
// hex digits of the SHA-256 of the matrix as rows of 0/1 joined by newlines, for every mask, with its version and its own
// choice of mask. Every one of these 45 symbols was also read back by a decoder (zxing-cpp 2.x) to its text when they
// were made. (segno writes one more zero pad byte after the terminator, also valid, so its symbols differ.)
const GOLDEN: { text: string; version: number; auto: number; masks: string[] }[] = [
  { text: "TWC", version: 1, auto: 2, masks: ["eef69e8195d6106e", "48f5ca942c00f05f", "6c740b42884af7d3", "53054ff8051ac645", "3036cf7c18642785", "34f90340b7619f1e", "fdc65c18afcbc167", "78f37415407d3978"] },
  { text: "https://new.thewomenscollective.club/members/rosa-diaz-12", version: 4, auto: 2, masks: ["74d46566deea32d3", "45095cef46ec2f99", "0d454ac63e2fa506", "10b5950f583e124f", "47007efb519ec837", "ae1ee54b24953d90", "8d391f7cb1b54995", "2417d7e2142cb604"] },
  { text: "https://thewomenscollective.club/members/nataša-šimić-3?ref=card", version: 5, auto: 2, masks: ["2325cc441192b665", "3fd6d8989394aaa6", "d5504e00980c2b1f", "d6e589a7a9df4109", "1bbac4a433e96e87", "b6bdef9bae4d6beb", "05f274cd8ae7b937", "e657aa286ac14087"] },
  { text: "https://new.thewomenscollective.club/members/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", version: 9, auto: 1, masks: ["dbcce7048ff6cf0c", "d96f954c74f815ee", "8d60ac59e6a65bcd", "34e36f24739785d8", "0af018cffb6c9512", "2c9b489447e1eef9", "2ba1c2ba5066e23d", "d200b2b69426e268"] },
  { text: "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", version: 10, auto: 0, masks: ["f8a692e420006d88", "84cf7020eecab23c", "c3d58fa09f509305", "e4c0d72530aee815", "d566745b691a4810", "919daa13cee1a6ec", "f6bd86bea4cbe32e", "a67e7f68b8b6bc32"] },
];
/** qrcodegen's matrix for "TWC" at mask 2, in full. */
const TWC_MASK_2 = [
  "111111100001001111111",
  "100000100000101000001",
  "101110101111101011101",
  "101110101000001011101",
  "101110101010101011101",
  "100000101101001000001",
  "111111101010101111111",
  "000000001010000000000",
  "101111100111001111100",
  "111101010001111001110",
  "110010101010101101010",
  "001110010001111001100",
  "110110101010100100110",
  "000000001010100100110",
  "111111100001010011010",
  "100000101110000110111",
  "101110101011010010100",
  "101110101001111001000",
  "101110101010101100000",
  "100000100011111001000",
  "111111101110100100110",
];
const rows = (m: boolean[][]) => m.map((r) => r.map((d) => (d ? "1" : "0")).join(""));
const digest = (m: boolean[][]) => createHash("sha256").update(rows(m).join("\n")).digest("hex").slice(0, 16);

describe("encodeQr", () => {
  it("draws, module for module, what an independent encoder draws, for every mask and version 1 to 10", () => {
    for (const g of GOLDEN) {
      g.masks.forEach((hash, mask) => {
        const code = encodeQr(g.text, { mask });
        expect([code.version, code.size, code.mask]).toEqual([g.version, g.version * 4 + 17, mask]);
        expect(digest(code.modules), `${g.text.slice(0, 30)} mask ${mask}`).toBe(hash);
      });
    }
    expect(rows(encodeQr("TWC", { mask: 2 }).modules)).toEqual(TWC_MASK_2);
  });

  it("keeps the mask with the lowest penalty, which is the one qrcodegen chooses", () => {
    for (const g of GOLDEN) {
      const code = encodeQr(g.text);
      expect(code.mask, g.text.slice(0, 30)).toBe(g.auto);
      const penalties = [0, 1, 2, 3, 4, 5, 6, 7].map((mask) => qrPenalty(encodeQr(g.text, { mask }).modules));
      expect(qrPenalty(code.modules)).toBe(Math.min(...penalties));
    }
  });

  it("refuses text longer than version 10 holds", () => {
    expect(encodeQr("x".repeat(213)).version).toBe(10);
    expect(() => encodeQr("x".repeat(214))).toThrow(/214 bytes/);
  });

  it("qrPath draws each dark module once, inside a 4-module quiet zone", () => {
    const code = encodeQr("TWC");
    const squares = [...qrPath(code).matchAll(/M(\d+) (\d+)h1v1h-1z/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(squares).toHaveLength(code.modules.flat().filter(Boolean).length);
    expect(Math.min(...squares.flat())).toBe(4);
    expect(Math.max(...squares.flat())).toBe(4 + code.size - 1);
  });
});
