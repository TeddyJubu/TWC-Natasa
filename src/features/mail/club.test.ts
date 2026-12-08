// The club rule's address reading (design TWCN-17 §3): every address a header names, in order, as a mail client reads it.
import { describe, expect, it } from "vitest";
import { addressesIn, firstAddress, headerMap, isClubMail } from "./club";

describe("addressesIn", () => {
  it("keeps a mailbox with an apostrophe or other allowed characters whole", () => {
    expect(firstAddress("Maya O'Brien <maya.o'brien@x.test>")).toBe("maya.o'brien@x.test");
    expect(firstAddress("o'brien@x.test")).toBe("o'brien@x.test");
    expect(addressesIn("a+b@x.test, Rosa <r!s#a@y.test>")).toEqual(["a+b@x.test", "r!s#a@y.test"]);
  });

  it("reads the address in angle brackets, never one written in the quoted name", () => {
    expect(addressesIn(`"info@thewomenscollective.club" <maya@x.test>`)).toEqual(["maya@x.test"]);
    expect(addressesIn(`"O'Brien, Maya" <maya@x.test>, rosa@y.test`)).toEqual(["maya@x.test", "rosa@y.test"]);
    expect(isClubMail(headerMap([{ name: "From", value: `"info@thewomenscollective.club" <maya@x.test>` }]), ["info@thewomenscollective.club"])).toBe(false);
  });
});
