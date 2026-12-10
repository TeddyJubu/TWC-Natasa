// The /account cards' error words (TWCN-21, MEM-7): a call that never got an answer says what the app says for that.
import { describe, expect, it } from "vitest";
import { UNREACHABLE } from "@/app/api";
import { errorMessage } from "./helpers";

describe("errorMessage", () => {
  it.each(["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."])("%s: the app's own sentence", (raw) => {
    expect(errorMessage(new TypeError(raw))).toBe(UNREACHABLE);
  });
  it("keeps a refusal's own sentence, and a generic one when there is none", () => {
    expect(errorMessage(new Error("That name is too long."))).toBe("That name is too long.");
    expect(errorMessage(null)).toBe("Something went wrong. Please try again.");
  });
  it("leaves another TypeError's words alone", () => {
    expect(errorMessage(new TypeError("x is not a function"))).toBe("x is not a function");
  });
});
