import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { handleAuthEvent } from "./auth-events";

const setup = () => {
  const qc = new QueryClient();
  qc.setQueryData(["viewer"], { signedIn: true, member: true });
  qc.setQueryData(["directory"], [{ id: "u1" }]);
  qc.setQueryData(["roster"], { leads: {}, members: [{ name: "Ann Example" }] });
  return { qc, router: vi.fn() };
};

describe("handleAuthEvent", () => {
  it("on sign-out drops the members-only directory and roster and resets the viewer", () => {
    const { qc, router } = setup();
    handleAuthEvent("SIGNED_OUT", qc, router);
    expect(router).toHaveBeenCalledOnce();
    expect(qc.getQueryData(["directory"])).toBeUndefined();
    expect(qc.getQueryData(["roster"])).toBeUndefined();
    expect(qc.getQueryData(["viewer"])).toBeUndefined();
  });

  it.each(["SIGNED_IN", "USER_UPDATED"])("on %s invalidates every query", (event) => {
    const { qc, router } = setup();
    const spy = vi.spyOn(qc, "invalidateQueries");
    handleAuthEvent(event, qc, router);
    expect(router).toHaveBeenCalledOnce();
    expect(spy).toHaveBeenCalledWith();
  });

  it("ignores token refreshes", () => {
    const { qc, router } = setup();
    handleAuthEvent("TOKEN_REFRESHED", qc, router);
    expect(router).not.toHaveBeenCalled();
    expect(qc.getQueryData(["viewer"])).toEqual({ signedIn: true, member: true });
  });
});

describe("signing out and members-only events", () => {
  it("drops every list and event page that could hold one, and keeps the public list", () => {
    const client = new QueryClient();
    const keys = [["cal", "member-events", {}], ["cal", "event", "inner", null], ["cal", "admin", "events", {}], ["events"], ["rsvps", "u1"]];
    for (const key of keys) client.setQueryData(key, { secret: true });
    client.setQueryData(["cal", "events", {}], { events: [] });
    handleAuthEvent("SIGNED_OUT", client, () => undefined);
    for (const key of keys) expect(client.getQueryData(key), key.join("/")).toBeUndefined();
    expect(client.getQueryData(["cal", "events", {}])).toEqual({ events: [] });
  });
  it("reruns the page's loader only after the caches are clear, so it can't read an old answer", () => {
    const client = new QueryClient();
    client.setQueryData(["cal", "event", "inner", null], { secret: true });
    let seen: unknown = "not run";
    handleAuthEvent("SIGNED_OUT", client, () => { seen = client.getQueryData(["cal", "event", "inner", null]); });
    expect(seen).toBeUndefined();
  });
});

describe("emitAuthEvent / onAuthEvent", () => {
  it("delivers sign-in and sign-out to listeners in this tab until they unsubscribe", async () => {
    const { emitAuthEvent, onAuthEvent } = await import("./auth-events");
    const seen: string[] = [];
    const off = onAuthEvent((e) => seen.push(e));
    emitAuthEvent("SIGNED_IN");
    emitAuthEvent("SIGNED_OUT");
    off();
    emitAuthEvent("SIGNED_IN");
    expect(seen).toEqual(["SIGNED_IN", "SIGNED_OUT"]);
  });

  it("tells other tabs too, over a BroadcastChannel", async () => {
    const { emitAuthEvent } = await import("./auth-events");
    const other = new BroadcastChannel("twc-auth");
    const got = new Promise((resolve) => (other.onmessage = (m) => resolve(m.data)));
    emitAuthEvent("SIGNED_OUT");
    expect(await got).toBe("SIGNED_OUT");
    other.close();
  });
});
