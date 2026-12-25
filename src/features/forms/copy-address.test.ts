import { describe, expect, it } from "vitest";
import { copyName, freeSlug, slugFrom } from "./form-draft";

const form = (name: string) => ({ name, intro: "", thanks: "", questions: [] });

describe("a copy's name and address", () => {
  it("are never the first form's own, however long its name is", () => {
    for (const name of ["Supper", "Winter Supper Club RSVP for members 2027", "x".repeat(80), "Très long ".repeat(8).trim()]) {
      const copy = copyName(form(name));
      expect(copy.length).toBeLessThanOrEqual(80);
      expect(copy).toMatch(/ \(copy\)$/);
      expect(slugFrom(copy)).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*-copy$/);
      expect(slugFrom(copy).length).toBeLessThanOrEqual(40);
      expect(slugFrom(copy)).not.toBe(slugFrom(name));
    }
  });
  it("step past the addresses already taken, within 40 characters", () => {
    expect(freeSlug("supper-copy", ["supper"])).toBe("supper-copy");
    expect(freeSlug("supper-copy", ["supper-copy", "supper-copy-2"])).toBe("supper-copy-3");
    expect(freeSlug("", [""])).toBe("");
    expect(freeSlug("contact", [])).toBe("contact-2"); // the site's own page: the server would refuse it
    const long = `${"x".repeat(35)}-copy`;
    expect(freeSlug(long, [long])).toBe(`${"x".repeat(35)}-co-2`);
  });
});
