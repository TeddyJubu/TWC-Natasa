// The /account cards' error words (TWCN-21, MEM-7): a call that never got an answer says what the app says for that.
import { afterEach, describe, expect, it, vi } from "vitest";
import { UNREACHABLE } from "@/app/api";
import { Refusal } from "@/app/refusal";
import type { Profile } from "@/features/members/queries";
import { asTags, errorMessage, landingAfterSave, rebaseProfile } from "./helpers";

describe("landingAfterSave (MEM-1): the Edit button Save and Discard hand focus to", () => {
  afterEach(() => vi.unstubAllGlobals());
  const land = (...args: Parameters<typeof landingAfterSave>) => {
    vi.stubGlobal("document", { getElementById: (id: string) => id, querySelector: (s: string) => s });
    return landingAfterSave(...args)() as unknown as string;
  };
  it("the open card her changes were in, even with the other card open too", () => {
    expect(land({ directory: true, words: true }, { bio: "New" })).toBe("account-edit-words");
    expect(land({ directory: true, words: true }, { role_title: "Owner" })).toBe("account-edit-directory");
    expect(land({ directory: true, words: true }, { bio: "New", role_title: "Owner" })).toBe("account-edit-directory");
  });
  it("else the card her changes were in, else the card she had open, else the directory switch", () => {
    expect(land({}, { looking_for: "Makers" })).toBe("account-edit-words");
    expect(land({ words: true }, { business: "Studio" })).toBe("account-edit-directory");
    expect(land({ words: true }, {})).toBe("account-edit-words");
    expect(land({}, { directory_visible: true })).toBe('#visibility [role="switch"]');
  });
  it("a neighborhood chosen in Where you belong lands on its Edit; with the Directory card open, on that one's, which comes first on the page", () => {
    expect(land({ where: true }, { neighborhood: "Astoria" })).toBe("account-edit-where");
    expect(land({ directory: true }, { neighborhood: "Astoria" })).toBe("account-edit-directory");
    expect(land({ where: true, directory: true }, { neighborhood: "Astoria" })).toBe("account-edit-directory");
    expect(land({ where: true }, { business: "Studio" })).toBe("account-edit-directory");
    expect(land({}, { neighborhood: null })).toBe("account-edit-directory");
    expect(land({ where: true }, {})).toBe("account-edit-where");
  });
});

describe("rebaseProfile: a profile saved beside her star, under the cards' draft", () => {
  const was = { full_name: "Rosa Diaz", role_title: "", neighborhood: null, bio: "I bake." } as unknown as Profile;
  const now = { ...was, role_title: "Baker", neighborhood: "Astoria" };
  it("a field put back as it was follows the new value; her own edits stay", () => {
    expect(rebaseProfile(was, now, { role_title: "", neighborhood: null, bio: "I bake bread." })).toEqual({ bio: "I bake bread." });
    expect(rebaseProfile(was, now, { role_title: "Owner" })).toEqual({ role_title: "Owner" });
  });
  it("a field she has just answered there wins over an older edit of it, once it is saved", () => {
    expect(rebaseProfile(was, now, { role_title: "Owner", bio: "I bake bread." }, { role_title: "Baker" })).toEqual({ bio: "I bake bread." });
    expect(rebaseProfile(was, { ...was, bio: "New." }, { role_title: "Owner" }, { role_title: "Baker" })).toEqual({ role_title: "Owner" });
  });
});

describe("errorMessage", () => {
  it.each(["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."])("%s: the app's own sentence", (raw) => {
    expect(errorMessage(new TypeError(raw))).toBe(UNREACHABLE);
  });
  it("keeps a refusal's own sentence, and a generic one when there is none", () => {
    expect(errorMessage(new Error("That name is too long."))).toBe("That name is too long.");
    expect(errorMessage(null)).toBe("Something went wrong. Please try again.");
  });
  it("says her session has ended, and that what she typed stays", () => {
    expect(errorMessage(new Refusal("Please sign in.", 401, "UNAUTHENTICATED"))).toBe("You’ve been signed out. Log in again in another tab, then try again here: what you typed stays.");
    expect(errorMessage(new Refusal("That link has expired.", 401, "LINK_EXPIRED"))).toBe("That link has expired.");
  });
  it("leaves another TypeError's words alone", () => {
    expect(errorMessage(new TypeError("x is not a function"))).toBe("x is not a function");
  });
});

describe("asTags", () => {
  it("cuts a short list into tags and leaves a sentence, a long part or nothing alone", () => {
    expect(asTags("Cafe owners, photographers; a florist.")).toEqual(["Cafe owners", "photographers", "a florist"]);
    expect(asTags("Cafe owners")).toEqual(["Cafe owners"]);
    expect(asTags("People who love bread, and anyone opening a cafe in Queens")).toBeNull();
    expect(asTags("Ceramicists, and their friends")).toBeNull();
    expect(asTags("  ")).toBeNull();
  });
});
