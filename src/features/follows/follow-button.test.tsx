// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("@/features/follows/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));

import { fake } from "@/test/fake-fns";
import { FollowButton } from "./FollowButton";

afterEach(() => { cleanup(); fake.reset(); });

const rosa = { name: "Rosa Diaz", catalogueNumber: 12, constellation: "wq" as const };
const viewer = (extra: object = {}) => [["viewer"], { signedIn: true, member: true, admin: false, constellation: "wq", ...extra }] as [unknown[], unknown];
const follows = (list: number[]) => [["follows"], list] as [unknown[], unknown];
const button = () => screen.getByRole("button", { name: /^Follow/ });

describe("FollowButton", () => {
  it("draws only for a member whose plan reads the directory, in the same constellation as the member", () => {
    for (const seed of [
      [viewer({ constellation: "nb" }), follows([])], // her posts stay in North Brooklyn, so she can't follow from Western Queens
      [viewer({ constellation: undefined }), follows([])],
      [viewer({ member: false, admin: true }), follows([])], // an admin with no membership
      [viewer({ locked: { directory: "Directory and chat rooms come with Member. Become a Member." } }), follows([])],
    ]) {
      cleanup();
      renderWithQueries(<FollowButton member={rosa} />, seed as [unknown[], unknown][]);
      expect(screen.queryByRole("button")).toBeNull();
    }
    cleanup();
    renderWithQueries(<FollowButton member={{ ...rosa, constellation: undefined }} />, [viewer(), follows([])]);
    expect(screen.queryByRole("button")).toBeNull();
    expect(fake.calls.filter(([name]) => name === "followsFn" || name === "setFollowFn")).toEqual([]);
  });

  it("waits for the list of those she follows before it shows either word", async () => {
    fake.results = [new Promise(() => {})];
    renderWithQueries(<FollowButton member={rosa} />, [viewer()]);
    await waitFor(() => expect(fake.calls).toEqual([["followsFn"]]));
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows Following before the server has answered, as a Like does", async () => {
    renderWithQueries(<FollowButton member={rosa} />, [viewer(), follows([])]);
    fake.results = [new Promise(() => {})];
    fireEvent.click(button());
    await waitFor(() => expect(button().textContent).toBe("Following Rosa Diaz. Press to stop following."));
    expect(button().getAttribute("aria-busy")).toBe("true");
  });

  it("follows at once, says so, reads the Following tab again, and stops following on a second press", async () => {
    const { queryClient } = renderWithQueries(<FollowButton member={rosa} />, [viewer(), follows([3]), [["feed", "following", "all"], { pages: [], pageParams: [] }]]);
    expect(button().textContent).toBe("Follow Rosa Diaz");
    fake.results = [{ following: true }];
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("You follow Rosa."));
    expect(fake.calls).toContainEqual(["setFollowFn", { member: 12, on: true }]);
    expect(queryClient.getQueryData(["follows"])).toEqual([3, 12]);
    expect(queryClient.getQueryState(["feed", "following", "all"])?.isInvalidated).toBe(true);
    expect(button().textContent).toBe("Following Rosa Diaz. Press to stop following.");
    fake.results = [{ following: false }];
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("You no longer follow Rosa."));
    expect(fake.calls).toContainEqual(["setFollowFn", { member: 12, on: false }]);
    expect(queryClient.getQueryData(["follows"])).toEqual([3]);
    expect(button().textContent).toBe("Follow Rosa Diaz");
  });

  it("opens as Following when she already does, and says what went wrong when the server refuses", async () => {
    renderWithQueries(<FollowButton member={rosa} />, [viewer(), follows([12])]);
    expect(button().textContent).toBe("Following Rosa Diaz. Press to stop following.");
    fake.results = [new Error("We couldn’t find that member in the directory.")];
    fireEvent.click(button());
    expect((await screen.findByRole("alert")).textContent).toBe("We couldn’t find that member in the directory.");
    expect(button().textContent).toBe("Following Rosa Diaz. Press to stop following."); // nothing changed
  });
});
