// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { installDomStubs } from "@/test/dom";
import { contrast } from "@/test/contrast";
import { AREAS, queensOptions } from "@/features/applications/schema";
import { CONSTELLATIONS } from "@/features/directory/constellations";
import { FindConstellation } from "./FindConstellation";
import { FIND } from "./find-areas";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));
installDomStubs();
afterEach(cleanup);

const search = (zip: string) => {
  fireEvent.change(screen.getByLabelText("Your zip code"), { target: { value: zip } });
  fireEvent.submit(screen.getByRole("search"));
  return screen.getAllByRole("status")[0]!;
};
const section = () => screen.getByRole("region", { name: "Find your constellation" });

describe("FindConstellation", () => {
  it("is a labelled search with an empty live region until she asks", () => {
    render(<FindConstellation />);
    expect(screen.getByRole("heading", { level: 2, name: "Find your constellation" })).toBeTruthy();
    const input = screen.getByLabelText("Your zip code");
    expect(input.getAttribute("inputmode")).toBe("numeric");
    expect(input.getAttribute("autocomplete")).toBe("postal-code");
    expect(input.hasAttribute("maxlength")).toBe(false); // a pasted " 11222-1234 " reaches the parser whole
    expect(screen.getByRole("status").getAttribute("aria-live")).toBe("polite");
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.getByRole("search", { name: "Find your constellation" })).toBeTruthy();
  });

  it("answers with her constellation and a Join button that opens the join flow with it chosen", () => {
    render(<FindConstellation />);
    const status = search("11222");
    expect(status.textContent).toContain("11222 is in North Brooklyn.");
    expect(within(section()).getByRole("link", { name: "Join North Brooklyn" }).getAttribute("href")).toBe("/join?area=north-brooklyn");
    expect(within(section()).queryByRole("form", { name: "Newsletter sign-up" })).toBeNull();
  });

  it("Elmhurst, East Elmhurst, Forest Hills and Rego Park are Western Queens, by zip and by name (owner, 2026-12-24)", () => {
    render(<FindConstellation />);
    for (const [zip, hood] of [["11373", "Elmhurst"], ["11369", "East Elmhurst"], ["11375", "Forest Hills"], ["11374", "Rego Park"]] as const) {
      const said = search(zip).textContent!;
      expect(said).toContain(`${zip} is in Western Queens.`);
      expect(said.split(/ — |\.|\u00a0/), zip).toContain(hood);
    }
    // The join form's own list for the area, so the two never part.
    const said = search("11375").textContent!;
    for (const hood of queensOptions) expect(said).toContain(hood);
  });

  it("says plainly when the zip only partly lies in a constellation", () => {
    render(<FindConstellation />);
    const status = search("11221");
    expect(status.textContent).toContain("Part of 11221 is in North Brooklyn.");
    expect(within(section()).getByRole("link", { name: "Join North Brooklyn" })).toBeTruthy();
  });

  it("for a zip none of the five covers, says so and offers the letter instead of a join button", () => {
    render(<FindConstellation />);
    const status = search("10451");
    expect(status.textContent).toContain("10451 isn’t in one of our five constellations yet.");
    const form = within(section()).getByRole("form", { name: "Newsletter sign-up" });
    expect(status.contains(form)).toBe(false); // never a form inside the live region
    expect(within(section()).queryByRole("link", { name: /^Join/ })).toBeNull();
  });

  it("hands the letter's sign-up the sender it is given, so the workbench never posts a real address", async () => {
    const sendLetter = vi.fn(async (_input: unknown) => {});
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    render(<FindConstellation sendLetter={sendLetter} />);
    search("10451");
    const form = within(section()).getByRole("form", { name: "Newsletter sign-up" });
    fireEvent.change(within(form).getByLabelText("Email"), { target: { value: "someone@example.com" } });
    fireEvent.click(within(form).getByRole("checkbox", { name: /send me the collective letter/i }));
    fireEvent.click(within(form).getByRole("button", { name: /sign me up/i }));
    await vi.waitFor(() => expect(sendLetter).toHaveBeenCalledTimes(1));
    expect(sendLetter.mock.calls[0]![0]).toMatchObject({ email: "someone@example.com", consent: true });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("asks again for something that isn't a zip, tied to the field", () => {
    render(<FindConstellation />);
    const status = search("abc");
    expect(status.textContent).toContain("Enter a five-digit zip code");
    const input = screen.getByLabelText("Your zip code");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(status.id);
    search("10014");
    expect(input.getAttribute("aria-invalid")).toBeNull();
  });

  it.each([["11222", "North Brooklyn", "north-brooklyn"], ["11106", "Western Queens", "queens"], ["11231", "Brownstone Brooklyn", "brownstone-brooklyn"],
    ["10023", "Uptown Manhattan", "uptown-manhattan"], ["10014", "Downtown Manhattan", "downtown-manhattan"]])("%s: Join %s goes to /join?area=%s", (zip, name, area) => {
    render(<FindConstellation />);
    search(zip);
    expect(within(section()).getByRole("link", { name: `Join ${name}` }).getAttribute("href")).toBe(`/join?area=${area}`);
  });

  it("each constellation's Join goes to a join area that exists", () => {
    for (const c of CONSTELLATIONS) {
      expect(AREAS.some((a) => a.id === FIND[c.id].area), c.id).toBe(true);
    }
  });

  it("keeps its words AA: ink and the error colour on the ground, the pill's paper on ink", () => {
    const css = readFileSync(`${process.cwd()}/src/styles.css`, "utf8");
    const token = (n: string) => new RegExp(`--color-sb-${n}:\\s*(#[0-9a-f]{6})`, "i").exec(css)![1]!;
    expect(contrast(token("ink"), token("ground"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("danger"), token("ground"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("paper"), token("ink"))).toBeGreaterThanOrEqual(4.5);
  });
});
