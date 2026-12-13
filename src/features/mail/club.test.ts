// The club rule's address reading (design TWCN-17 §3): every address a header names, in order, as a mail client reads it.
import { describe, expect, it } from "vitest";
import { addressesIn, clubAddressOf, firstAddress, headerMap, isClubMail, namesAddress } from "./club";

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

describe("the club address a message came to (TWCN-25)", () => {
  const CLUB = ["info@club.test", "nb@club.test", "queens@club.test"];
  const h = (headers: Record<string, string>) => headerMap(Object.entries(headers).map(([name, value]) => ({ name, value })));

  it("is the first club address in To, Cc, Delivered-To, X-Forwarded-To, X-Original-To, in that order", () => {
    expect(clubAddressOf(h({ From: "info@club.test", To: "Maya <maya@x.test>, North Brooklyn <NB@club.test>", Cc: "info@club.test" }), CLUB)).toBe("nb@club.test");
    expect(clubAddressOf(h({ To: "maya@x.test", Cc: "queens@club.test, nb@club.test" }), CLUB)).toBe("queens@club.test");
    expect(clubAddressOf(h({ To: "undisclosed-recipients:;", "Delivered-To": "me@gmail.test", "X-Forwarded-To": "queens@club.test" }), CLUB)).toBe("queens@club.test");
    expect(clubAddressOf(h({ To: "maya@x.test", "X-Original-To": "nb@club.test" }), CLUB)).toBe("nb@club.test");
  });

  it("is the From first for mail the club sent, and never an address outside the list or one written as a name", () => {
    expect(clubAddressOf(h({ From: "TWC <nb@club.test>", To: "info@club.test" }), CLUB, true)).toBe("nb@club.test");
    expect(clubAddressOf(h({ From: "TWC <nb@club.test>", To: "info@club.test" }), CLUB)).toBe("info@club.test");
    expect(clubAddressOf(h({ To: "uptown@club.test, \"nb@club.test\" <maya@x.test>", Subject: "nb@club.test", "Reply-To": "nb@club.test" }), CLUB)).toBeNull();
  });

  it("reads one address's mail from a cached row's From, To and Cc as addresses", () => {
    const row = { from_addr: "\"queens@club.test\" <spoof@x.test>", to_addr: "info@club.test", cc_addr: "Rosa <rosa@x.test>, NB <nb@club.test>" };
    expect(namesAddress(row, "nb@club.test")).toBe(true);
    expect(namesAddress(row, "info@club.test")).toBe(true);
    expect(namesAddress(row, "queens@club.test")).toBe(false);
  });
});
