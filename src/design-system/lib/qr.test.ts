import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { encodeQr, qrPath, qrPenalty } from "./qr";

// Golden values from an independent implementation, Project Nayuki's Python qrcodegen 1.8.0:
// QrCode.encode_segments([QrSegment.make_bytes(text.encode())], Ecc.MEDIUM, mask=m, boostecl=False); each is the first 16
// hex digits of the SHA-256 of the matrix as rows of 0/1 joined by newlines, for every mask, with its version and its own
// choice of mask. Every one of these 80 symbols, one input for each version 1 to 10, was also read back by a decoder (zxing-cpp 2.x) to its text when they
// were made. (segno writes one more zero pad byte after the terminator, also valid, so its symbols differ.)
const GOLDEN: { text: string; version: number; auto: number; masks: string[] }[] = [
  { text: "TWC", version: 1, auto: 2, masks: ["eef69e8195d6106e", "48f5ca942c00f05f", "6c740b42884af7d3", "53054ff8051ac645", "3036cf7c18642785", "34f90340b7619f1e", "fdc65c18afcbc167", "78f37415407d3978"] },
  { text: "https://twc.example/m/ab-1", version: 2, auto: 3, masks: ["4424d8982c974a75", "01d0d4ebe61db4bb", "2e37cc94d5acd1f5", "0cb32fee2cc9ca7a", "fd1cce73ebfa4bee", "ce9729a36184d83c", "7ea00030ededf08f", "96d1d0e63889a605"] },
  { text: "https://club.example/members/ana-novak-3", version: 3, auto: 2, masks: ["88174aab64efb100", "00f99c861d7939af", "f0a6b3534bc815c9", "56872e3863a78499", "563fa5642adc9f59", "f93e0550b231bd64", "f52559f0486e205b", "2bc9fbe0ecc487f5"] },
  { text: "https://new.thewomenscollective.club/members/rosa-diaz-12", version: 4, auto: 2, masks: ["74d46566deea32d3", "45095cef46ec2f99", "0d454ac63e2fa506", "10b5950f583e124f", "47007efb519ec837", "ae1ee54b24953d90", "8d391f7cb1b54995", "2417d7e2142cb604"] },
  { text: "https://thewomenscollective.club/members/nataša-šimić-3?ref=card", version: 5, auto: 2, masks: ["2325cc441192b665", "3fd6d8989394aaa6", "d5504e00980c2b1f", "d6e589a7a9df4109", "1bbac4a433e96e87", "b6bdef9bae4d6beb", "05f274cd8ae7b937", "e657aa286ac14087"] },
  { text: "https://new.thewomenscollective.club/members/nnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnn-12", version: 6, auto: 2, masks: ["2bd66cd076bfcc17", "2c20ffaec75ddb84", "ebdc9d53f4d94927", "647fb68e11860fc7", "0c85ea5900885879", "bce5df884fbd8637", "10e5cdbbae15c080", "f40dd490cebd4a8a"] },
  { text: "https://new.thewomenscollective.club/members/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb-7", version: 7, auto: 2, masks: ["5b64b7821dd9056c", "8ea34139e38f66aa", "0224903f94756c8f", "0b60840e0402090f", "fe46edac92b3b0c3", "079c5d50fe5d914c", "006819999739840d", "e137632502179116"] },
  { text: "https://new.thewomenscollective.club/members/cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc-4", version: 8, auto: 2, masks: ["77c7da3ce1a8f94b", "dde1fdcc3df52344", "8d7a85bb7e61aaa3", "1cd0f3900b711b47", "87d6b89b497a74d0", "5861a333aa6ceb95", "15dadc93397ee513", "68774b11634a96ec"] },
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
    expect(GOLDEN.map((g) => g.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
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
