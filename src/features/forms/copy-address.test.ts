import { describe, expect, it } from "vitest";
import { copyName, slugFrom } from "./form-draft";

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
});
