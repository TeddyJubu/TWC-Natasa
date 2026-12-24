import { beforeEach, describe, expect, it, vi } from "vitest";
import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { Refusal } from "@/app/refusal";
import { fake } from "@/test/fake-fns";

vi.mock("@/features/admin/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
const emailApproval = vi.hoisted(() => vi.fn(async (_id: string) => ({ queued: true }) as { queued: true } | { queued: false; reason: string }));
vi.mock("./approval-email", () => ({ emailApproval: (id: string) => emailApproval(id) }));

import {
  adminApplicationsQuery, adminBookingsQuery, adminMembersQuery, adminNeighborhoodsQuery,
} from "./queries";
import {
  createNeighborhood, createNeighborhoodMutation, removeApplicationMutation, removeMemberMutation, reviewApplicationMutation, setBookingStatusMutation,
  setMemberStatusMutation, updateNeighborhood, updateNeighborhoodMutation,
} from "./mutations";

const run = (q: { queryFn?: unknown }) => (q.queryFn as (c: unknown) => Promise<unknown>)({});
const denied = new Error("Admins only.");
const keys = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((c) => (c[0] as { queryKey: unknown }).queryKey);
const form = (i: number) => fake.calls[i][1] as FormData;

beforeEach(() => {
  fake.reset();
  emailApproval.mockClear();
  vi.restoreAllMocks();
});

describe("admin queries", () => {
  it("use the admin keys", () => {
    expect(adminApplicationsQuery.queryKey).toEqual(["admin", "applications"]);
    expect(adminMembersQuery.queryKey).toEqual(["admin", "members"]);
    expect(adminNeighborhoodsQuery.queryKey).toEqual(["admin", "neighborhoods"]);
    expect(adminBookingsQuery.queryKey).toEqual(["admin", "bookings"]);
  });

  it.each([
    ["applications", adminApplicationsQuery, "adminApplicationsFn"],
    ["members", adminMembersQuery, "adminMembersFn"],
    ["neighborhoods", adminNeighborhoodsQuery, "adminNeighborhoodsFn"],
    ["bookings", adminBookingsQuery, "adminBookingsFn"],
  ] as const)("%s: returns the server's rows, and throws its error", async (_name, query, fn) => {
    fake.results = [[{ id: "x" }], denied];
    expect(await run(query)).toEqual([{ id: "x" }]);
    await expect(run(query)).rejects.toBe(denied);
    expect(fake.calls).toEqual([[fn], [fn]]);
  });
});

describe("admin mutations", () => {
  const setup = () => {
    const qc = new QueryClient();
    return { qc, spy: vi.spyOn(qc, "invalidateQueries") };
  };

  it("approving an application is one call, approve and welcome, and refreshes applications, members, directory, public cards and intros", async () => {
    const { qc, spy } = setup();
    fake.results = [{ applicationId: "a1", welcome: { queued: true } }];
    const decision = await new MutationObserver(qc, reviewApplicationMutation(qc)).mutate({ id: "a1", status: "approved", was: "pending" });
    // No second call from the browser for the welcome: a closed tab can't leave her approved and untold.
    expect(fake.calls).toEqual([["approveAndWelcomeFn", { kind: "application", id: "a1", was: "pending" }]]);
    expect(emailApproval).not.toHaveBeenCalled();
    expect(decision).toEqual({ did: "approved", applicationId: "a1", welcome: { queued: true } });
    expect(keys(spy)).toEqual([["admin", "applications"], ["admin", "members"], ["admin", "actions"], ["admin", "decision-mails"], ["directory"], ["public-profiles"], ["intros"], ["badges"], ["admin", "counts"], ["admin", "home"]]);
  });

  it("a decline sends no email", async () => {
    const { qc } = setup();
    fake.results = [null];
    expect(await new MutationObserver(qc, reviewApplicationMutation(qc)).mutate({ id: "a1", status: "declined", was: "pending" })).toEqual({ did: "declined", email: "not-asked" });
    expect(fake.calls).toEqual([["reviewApplicationFn", { id: "a1", status: "declined", was: "pending" }]]);
    expect(emailApproval).not.toHaveBeenCalled();
  });

  it.each([
    ["application", reviewApplicationMutation],
    ["member", setMemberStatusMutation],
  ] as const)("%s: only the admin's explicit choice takes the sending path", async (kind, mutation) => {
    const { qc, spy } = setup();
    fake.results = [{ queued: false, reason: "no-address" }];
    expect(await new MutationObserver(qc, mutation(qc)).mutate({ id: "x1", status: "declined", was: "pending", sendDeclineEmail: true }))
      .toEqual({ did: "declined", email: "no-address" });
    expect(fake.calls).toEqual([["declineAndEmailFn", { kind, id: "x1", was: "pending" }]]);
    expect(keys(spy)).toContainEqual(["admin", "applications"]);
    fake.reset();
    fake.results = [null];
    await new MutationObserver(qc, mutation(qc)).mutate({ id: "x1", status: "pending", was: "declined", sendDeclineEmail: true });
    expect(fake.calls.map(([name]) => name)).not.toContain("declineAndEmailFn");
  });

  it("undo-decline (back to pending) sends no email", async () => {
    const { qc } = setup();
    fake.results = [null];
    expect(await new MutationObserver(qc, reviewApplicationMutation(qc)).mutate({ id: "a1", status: "pending", was: "declined" })).toEqual({ did: "pending" });
    expect(fake.calls).toEqual([["reviewApplicationFn", { id: "a1", status: "pending", was: "declined" }]]);
    expect(emailApproval).not.toHaveBeenCalled();
  });

  it("a member status change saves it and refreshes members, applications, directory, public cards and intros", async () => {
    const { qc, spy } = setup();
    fake.results = [null];
    await new MutationObserver(qc, setMemberStatusMutation(qc)).mutate({ id: "u1", status: "declined", was: "approved" });
    expect(fake.calls).toEqual([["setMemberStatusFn", { id: "u1", status: "declined", was: "approved" }]]);
    expect(keys(spy)).toEqual([["admin", "applications"], ["admin", "members"], ["admin", "actions"], ["admin", "decision-mails"], ["directory"], ["public-profiles"], ["intros"], ["badges"], ["admin", "counts"], ["admin", "home"]]);
  });

  it("approving a member is the same one call, and carries back what the server did", async () => {
    const { qc } = setup();
    fake.results = [{ applicationId: "app-9", welcome: { queued: true } }, { applicationId: null, welcome: { queued: false, reason: "no-application" } }];
    expect(await new MutationObserver(qc, setMemberStatusMutation(qc)).mutate({ id: "u1", status: "approved", was: "pending" }))
      .toEqual({ did: "approved", applicationId: "app-9", welcome: { queued: true } });
    expect(await new MutationObserver(qc, setMemberStatusMutation(qc)).mutate({ id: "u2", status: "approved", was: "pending" }))
      .toEqual({ did: "approved", applicationId: null, welcome: { queued: false, reason: "no-application" } });
    expect(fake.calls).toEqual([["approveAndWelcomeFn", { kind: "member", id: "u1", was: "pending" }], ["approveAndWelcomeFn", { kind: "member", id: "u2", was: "pending" }]]);
    expect(emailApproval).not.toHaveBeenCalled();
  });

  it("closing an application as a duplicate, and reopening it, is its own call: no decision and no email path", async () => {
    const { qc, spy } = setup();
    fake.results = [undefined, undefined];
    expect(await new MutationObserver(qc, reviewApplicationMutation(qc)).mutate({ id: "a1", closed: true })).toEqual({ did: "closed" });
    expect(await new MutationObserver(qc, reviewApplicationMutation(qc)).mutate({ id: "a1", closed: false })).toEqual({ did: "reopened" });
    expect(fake.calls).toEqual([["closeAsDuplicateFn", { id: "a1", closed: true }], ["closeAsDuplicateFn", { id: "a1", closed: false }]]);
    expect(keys(spy)).toContainEqual(["admin", "applications"]);
    expect(emailApproval).not.toHaveBeenCalled();
  });

  it("removing an application sends confirm: true and refreshes every admin list and count", async () => {
    const { qc, spy } = setup();
    fake.results = [undefined];
    await new MutationObserver(qc, removeApplicationMutation(qc)).mutate("a1");
    expect(fake.calls).toEqual([["removeApplicationFn", { id: "a1", confirm: true }]]);
    expect(keys(spy)).toEqual([["admin", "applications"], ["admin", "notes"], ["admin", "logged-actions"], ["admin", "decision-mails"], ["admin", "counts"], ["admin", "home"]]);
  });

  it("removing a member sends confirm: true and refreshes every list she was on, after a refusal too", async () => {
    const lists = [["admin"], ["directory"], ["public-profiles"], ["intros"], ["badges"], ["feed"], ["events"], ["rsvps"]];
    const { qc, spy } = setup();
    fake.results = [undefined, denied];
    await new MutationObserver(qc, removeMemberMutation(qc)).mutate("m1");
    expect(fake.calls).toEqual([["removeMemberFn", { id: "m1", confirm: true }]]);
    expect(keys(spy)).toEqual(expect.arrayContaining(lists));
    spy.mockClear();
    await expect(new MutationObserver(qc, removeMemberMutation(qc)).mutate("m1")).rejects.toBe(denied);
    expect(keys(spy)).toEqual(expect.arrayContaining(lists));
  });

  it("a booking status change saves it and refreshes admin bookings", async () => {
    const { qc, spy } = setup();
    fake.results = [null];
    await new MutationObserver(qc, setBookingStatusMutation(qc)).mutate({ id: "b1", status: "confirmed", was: "requested", date: "2027-01-05", time: "Morning" });
    expect(fake.calls).toEqual([["setBookingStatusFn", { id: "b1", status: "confirmed", was: "requested", date: "2027-01-05", time: "Morning" }]]);
    expect(keys(spy)).toEqual([["admin", "bookings"], ["admin", "counts"], ["admin", "home"]]); // and the sidebar's badges (A-44)
  });

  it("a booking answered by someone else first reads the list again, any other failure doesn't", async () => {
    const press = { id: "b1", status: "confirmed", was: "requested", date: "2027-01-05", time: "Morning" } as const;
    const { qc, spy } = setup();
    fake.results = [new Refusal("That request has already been answered.", 409, "CONFLICT")];
    await expect(new MutationObserver(qc, setBookingStatusMutation(qc)).mutate(press)).rejects.toThrow("already");
    expect(keys(spy)).toContainEqual(["admin", "bookings"]);
    spy.mockClear();
    fake.results = [denied];
    await expect(new MutationObserver(qc, setBookingStatusMutation(qc)).mutate(press)).rejects.toBe(denied);
    expect(spy).not.toHaveBeenCalled();
  });

  it("rejects with the server's error and invalidates nothing", async () => {
    const { qc, spy } = setup();
    const refused = new Refusal("Admins only.", 403, "FORBIDDEN");
    fake.results = [refused];
    await expect(new MutationObserver(qc, reviewApplicationMutation(qc)).mutate({ id: "a1", status: "approved", was: "pending" })).rejects.toBe(refused);
    expect(spy).not.toHaveBeenCalled();
  });

  it("a decision whose answer was lost reads the lists again, since it may have landed", async () => {
    const { qc, spy } = setup();
    const lost = new Refusal("Something went wrong. Please try again.", 502, "INTERNAL");
    fake.results = [lost];
    await expect(new MutationObserver(qc, setMemberStatusMutation(qc)).mutate({ id: "x1", status: "declined", was: "pending" })).rejects.toBe(lost);
    expect(keys(spy)).toEqual(expect.arrayContaining([["admin", "applications"], ["admin", "members"]]));
  });

  it.each([["application", reviewApplicationMutation], ["member", setMemberStatusMutation]] as const)(
    "%s: a decision refused because another admin decided first reads the lists again", async (_kind, mutation) => {
      const { qc, spy } = setup();
      const decided = new Refusal("Maya Chen has already declined this application, so this decision wasn’t saved.", 409, "DECIDED_MEANWHILE");
      fake.results = [decided];
      await expect(new MutationObserver(qc, mutation(qc)).mutate({ id: "x1", status: "approved", was: "pending" })).rejects.toBe(decided);
      expect(keys(spy)).toEqual(expect.arrayContaining([["admin", "applications"], ["admin", "members"], ["admin", "counts"], ["admin", "home"]]));
    });

  // Listed literally on purpose: a rename cascades to profiles and events, so every cache showing one refreshes.
  const hoodKeys = [
    ["neighborhoods"], ["admin", "neighborhoods"], ["admin", "members"], ["directory"], ["public-profiles"], ["intros"], ["profile"], ["events"], ["admin", "counts"], ["admin", "home"],
  ];

  it("creating a neighborhood saves the row first, then uploads the logo for that slug", async () => {
    const { qc, spy } = setup();
    const logo = new File(["x"], "Logo.PNG", { type: "image/png" });
    fake.results = [null, "woodside.png"];
    await new MutationObserver(qc, createNeighborhoodMutation(qc)).mutate({
      name: " Woodside ", slug: "woodside", color: "#123456", sort_order: 8, logo,
    });
    expect(fake.calls[0]).toEqual(["createNeighborhoodFn", { name: "Woodside", slug: "woodside", color: "#123456", sort_order: 8 }]);
    expect(fake.calls[1][0]).toBe("/api/neighborhood-logos");
    expect([form(1).get("slug"), (form(1).get("file") as File).name]).toEqual(["woodside", "Logo.PNG"]);
    expect(keys(spy)).toEqual(hoodKeys);
  });

  it("creating without a logo only saves the row", async () => {
    fake.results = [null];
    await createNeighborhood({ name: "Woodside", slug: "woodside", color: "#123456", sort_order: 0 });
    expect(fake.calls).toEqual([["createNeighborhoodFn", { name: "Woodside", slug: "woodside", color: "#123456", sort_order: 0 }]]);
  });

  it("a failed save (e.g. a duplicate slug) never uploads the logo", async () => {
    const duplicate = new Error("That already exists.");
    fake.results = [duplicate];
    const logo = new File(["x"], "l.webp", { type: "image/webp" });
    await expect(createNeighborhood({ name: "Woodside", slug: "woodside", color: "#123456", sort_order: 0, logo })).rejects.toBe(duplicate);
    expect(fake.calls.map((c) => c[0])).toEqual(["createNeighborhoodFn"]);
  });

  it("keeps the new row and says so when the logo upload fails, still refreshing the lists", async () => {
    const { qc, spy } = setup();
    fake.results = [null, new Error("disk full")];
    const logo = new File(["x"], "l.webp", { type: "image/webp" });
    await expect(
      new MutationObserver(qc, createNeighborhoodMutation(qc)).mutate({ name: "Woodside", slug: "woodside", color: "#123456", sort_order: 0, logo }),
    ).rejects.toThrow("Neighborhood added, but the logo didn't upload: disk full");
    expect(keys(spy)).toEqual(hoodKeys);
  });

  it.each([
    ["a bad slug", { slug: "Wood Side" }, /slug/i],
    ["a bad color", { color: "blue" }, /color/i],
    ["a JPG logo", { logo: new File(["x"], "l.jpg", { type: "image/jpeg" }) }, /PNG or WebP/],
    ["an oversized logo", { logo: new File([new Uint8Array(2 * 1024 * 1024 + 1)], "l.png", { type: "image/png" }) }, /2 MB/],
  ])("rejects %s before any network call", async (_label, over, message) => {
    await expect(createNeighborhood({ name: "Woodside", slug: "woodside", color: "#123456", sort_order: 0, ...over })).rejects.toThrow(message);
    expect(fake.calls).toEqual([]);
  });

  const edit = { slug: "astoria", name: "Astoria North", color: "#ff9a1f", active: false, sort_order: 2 };

  it("updating saves the row fields first (the slug only as the key), then the logo, and refreshes everything that shows it", async () => {
    const { qc, spy } = setup();
    const logo = new File(["x"], "l.png", { type: "image/png" });
    fake.results = [null, "astoria.png"];
    const out = await new MutationObserver(qc, updateNeighborhoodMutation(qc)).mutate({ ...edit, previousLogoPath: "astoria.png", logo });
    expect(fake.calls[0]).toEqual(["updateNeighborhoodFn", edit]);
    expect([fake.calls[1][0], form(1).get("slug")]).toEqual(["/api/neighborhood-logos", "astoria"]);
    expect(out).toEqual({});
    expect(keys(spy)).toEqual(hoodKeys);
  });

  it("a failed row update never uploads the logo", async () => {
    fake.results = [denied];
    const logo = new File(["x"], "l.webp", { type: "image/webp" });
    await expect(updateNeighborhood({ ...edit, previousLogoPath: null, logo })).rejects.toBe(denied);
    expect(fake.calls.map((c) => c[0])).toEqual(["updateNeighborhoodFn"]);
  });

  it("a failed logo upload after the fields saved says the changes were kept", async () => {
    const { qc, spy } = setup();
    const logo = new File(["x"], "l.webp", { type: "image/webp" });
    fake.results = [null, new Error("disk full")];
    await expect(
      new MutationObserver(qc, updateNeighborhoodMutation(qc)).mutate({ ...edit, previousLogoPath: null, logo }),
    ).rejects.toThrow("Changes saved, but the logo didn't upload: disk full");
    expect(keys(spy)).toEqual(hoodKeys);
  });

  it("updating without a logo only saves the row fields", async () => {
    fake.results = [null];
    expect(await updateNeighborhood({ ...edit, previousLogoPath: "astoria.png" })).toEqual({});
    expect(fake.calls).toEqual([["updateNeighborhoodFn", edit]]);
  });

  it("a new logo alone leaves the row fields out", async () => {
    fake.results = ["astoria.png"];
    await updateNeighborhood({ slug: "astoria", previousLogoPath: null, logo: new File(["x"], "l.png", { type: "image/png" }) });
    expect(fake.calls.map((c) => c[0])).toEqual(["/api/neighborhood-logos"]);
  });

  it("rejects an invalid update before any network call", async () => {
    await expect(updateNeighborhood({ ...edit, color: "#ff9a1", previousLogoPath: null })).rejects.toThrow(/color/i);
    const logo = new File(["x"], "l.gif", { type: "image/gif" });
    await expect(updateNeighborhood({ ...edit, previousLogoPath: null, logo })).rejects.toThrow(/PNG or WebP/);
    expect(fake.calls).toEqual([]);
  });
});
