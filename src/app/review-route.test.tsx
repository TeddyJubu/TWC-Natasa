// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { expectTied } from "@/test/field-errors";
import { isNotFound } from "@tanstack/react-router";
import { renderWithQueries } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";
import { fake } from "@/test/fake-fns";

vi.mock("@/features/member-links/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/forms-state/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/form-copy/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route } from "@/routes/review";

afterEach(() => {
  cleanup();
  fake.reset();
});

const TOKEN = "a".repeat(43);
const prefill = { firstName: "Rosa", values: {
  full_name: "Rosa Diaz", email: "rosa@x.test", business_practice: "Rosa’s", profession_role: "", website_social: "", neighborhood_city: "Astoria", interests: "",
} };
type Loader = (ctx: { deps: { t?: string } }) => Promise<unknown>;
const load = (t?: string) => (Route.options.loader as unknown as Loader)({ deps: { t } });
const show = (closed: string | null = null) => {
  vi.spyOn(Route, "useLoaderData").mockReturnValue({ token: TOKEN, prefill, closed } as never);
  const Page = Route.options.component as React.ComponentType;
  return renderWithQueries(<Page />);
};

describe("/review", () => {
  it("is noindex and never sends its URL (with the token) as a referrer", () => {
    const { meta } = (Route.options.head as () => { meta: Record<string, string>[] })();
    expect(meta).toContainEqual({ name: "robots", content: "noindex" });
    expect(meta).toContainEqual({ name: "referrer", content: "no-referrer" });
  });

  it("is a 404 without a token, or when the server says the token doesn't open the form", async () => {
    expect(isNotFound(await load().catch((e: unknown) => e))).toBe(true);
    expect(fake.calls).toEqual([]);
    fake.results = [null];
    expect(isNotFound(await load(TOKEN).catch((e: unknown) => e))).toBe(true);
    expect(fake.calls).toEqual([["openReviewFn", { token: TOKEN }]]);
  });

  it("keeps a valid link on 200 with closed words when reviews are paused", async () => {
    fake.results = [prefill, { kind: "review", open: false, closed: "Reviews paused." }, { "Existing members": "Our members" }];
    await expect(load(TOKEN)).resolves.toEqual({ token: TOKEN, prefill, closed: "Reviews paused.", copy: { "Existing members": "Our members" } });
    show("Reviews paused.");
    expect(screen.getByRole("heading", { name: "Member reviews are paused" })).toBeTruthy();
    expect(screen.getByText("Reviews paused.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Submit my review/ })).toBeNull();
  });

  it("greets her by first name with her details prefilled, and nothing preselected", () => {
    show();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expectNoSkippedHeadings();
    expect(screen.getByText(/Hello Rosa/)).toBeTruthy();
    expect((screen.getByLabelText("Full name") as HTMLInputElement).value).toBe("Rosa Diaz");
    expect((screen.getByLabelText(/Broad neighborhood/) as HTMLInputElement).value).toBe("Astoria");
    expect([...document.querySelectorAll<HTMLInputElement>("input[type=radio]")].some((r) => r.checked)).toBe(false);
  });

  it("offers no public listing (members-only directory), then sends the review with the token", async () => {
    show();
    fireEvent.click(screen.getByLabelText("Yes, keep me connected to the free community of The Women’s Collective."));
    expect(screen.queryByLabelText(/Public listing/)).toBeNull();
    expect(screen.queryByLabelText(/Public directory removal/)).toBeNull();
    fireEvent.click(screen.getByLabelText("Member-only listing."));
    fireEvent.click(screen.getByLabelText("Information correction"));
    fake.results = [undefined];
    fireEvent.submit(screen.getByRole("button", { name: /Submit my review/ }).closest("form")!);
    await screen.findByText("Thank you — your response is saved.");
    expect(fake.calls).toEqual([["/api/review", expect.objectContaining({
      token: TOKEN, honeypot: "", full_name: "Rosa Diaz", membership: "keep", directory: "member_only",
      correction_requests: ["req_info_correction"],
    })]]);
  });

  it("ties the shared check's error to its question, and a social handle never blocks Submit", async () => {
    show();
    const website = screen.getByLabelText(/Website or public social link/) as HTMLInputElement;
    expect([website.type, website.inputMode]).toEqual(["text", "url"]);
    fireEvent.change(website, { target: { value: "@rosasbakes" } });
    fireEvent.submit(screen.getByRole("button", { name: /Submit my review/ }).closest("form")!);
    const summary = await screen.findByRole("alert");
    expect(summary.textContent).toMatch(/Please fix 1 answer before sending/);
    const group = screen.getByRole("group", { name: /stay part of/i });
    expectTied(group, /Please choose whether you would like to stay connected/);
    expect(fake.calls).toEqual([]);
    fireEvent.click(screen.getByLabelText("Yes, keep me connected to the free community of The Women’s Collective."));
    expect(screen.queryByRole("alert")).toBeNull();
    fake.results = [undefined];
    fireEvent.submit(screen.getByRole("button", { name: /Submit my review/ }).closest("form")!);
    await screen.findByText("Thank you — your response is saved.");
    expect(fake.calls).toEqual([["/api/review", expect.objectContaining({ website_social: "@rosasbakes" })]]);
  });

  it("shows the server's answer when the link is no longer valid", async () => {
    show();
    fireEvent.click(screen.getByLabelText("I am not sure; please contact me."));
    fake.results = [new Error("This link isn’t valid: it may have expired or already been used.")];
    fireEvent.submit(screen.getByRole("button", { name: /Submit my review/ }).closest("form")!);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/isn’t valid/));
  });
});
