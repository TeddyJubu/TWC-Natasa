// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Refusal } from "@/app/refusal";
import { FakeService, PEOPLE } from "@/test/fake-messages";
import { createApi, expiry, REQUEST_TIMEOUT_MS } from "./messages-client";

beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); vi.setSystemTime(new Date("2026-12-20T15:00:00Z")); });
afterEach(() => { vi.useRealTimers(); });

const setup = () => {
  const service = new FakeService(PEOPLE);
  const site = service.site("me");
  const api = createApi(site, { fetch: service.fetch });
  return { service, site, api };
};

describe("the REST client", () => {
  it("asks with the member token as a bearer", async () => {
    const { service, api } = setup();
    service.room("me", "ines", "me");
    await api.call("GET", "/v1/conversations");
    expect(service.calls[0]!.token).toBe(service.tokenFor("me"));
    expect(service.calls[0]!.method).toBe("GET");
  });

  it("reads when a token runs out from the token itself", () => {
    const { service } = setup();
    expect(expiry(service.tokenFor("me", Date.now()), Date.now())).toBe(Date.now() + 600_000);
    expect(expiry("not-a-token", 5)).toBe(5 + 600_000);
  });

  it("asks for a new token a minute before the old one runs out", async () => {
    const { site, api } = setup();
    api.start();
    await api.session();
    expect(site.sessions).toBe(1);
    await vi.advanceTimersByTimeAsync(8 * 60_000);
    expect(site.sessions).toBe(1);
    await vi.advanceTimersByTimeAsync(60_000 + 10);
    expect(site.sessions).toBe(2);
    api.stop();
  });

  it("asks for a new token before a request when the one it has is about to run out", async () => {
    const { service, site, api } = setup();
    service.room("me", "ines", "me");
    await api.call("GET", "/v1/conversations");
    vi.setSystemTime(Date.now() + 9.5 * 60_000);
    await api.call("GET", "/v1/conversations");
    expect(site.sessions).toBe(2);
    expect(service.calls[1]!.token).not.toBe(service.calls[0]!.token);
  });

  it("asks once for a new token however many calls wait for it", async () => {
    const { service, site, api } = setup();
    service.room("me", "ines", "me");
    await Promise.all([api.call("GET", "/v1/conversations"), api.call("GET", "/v1/conversations"), api.call("GET", "/v1/conversations")]);
    expect(site.sessions).toBe(1);
  });

  it("on a 401 gets a new token and asks again, once", async () => {
    const { service, site, api } = setup();
    service.room("me", "ines", "me");
    await api.call("GET", "/v1/conversations");
    service.rejectTokensBefore = Date.now() + 1; // everything minted so far is refused
    vi.setSystemTime(Date.now() + 1000);
    await api.call("GET", "/v1/conversations");
    expect(site.sessions).toBe(2);
    expect(service.calls.map((c) => c.path)).toEqual(["/v1/conversations", "/v1/conversations", "/v1/conversations"]);
  });

  it("gives up with a refusal when the second answer is a 401 too", async () => {
    const { service, api } = setup();
    service.rejectTokensBefore = Date.now() + 10 * 60_000;
    const e = await api.call("GET", "/v1/conversations").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Refusal);
    expect(e).toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
    expect(service.calls).toHaveLength(2);
  });

  it("makes every failure a refusal with the service's own words and code", async () => {
    const { api } = setup();
    const e = await api.call("GET", "/v1/conversations/nope/messages").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Refusal);
    expect(e).toMatchObject({ status: 404, code: "NOT_FOUND", message: "No." });
  });

  it("makes no answer a refusal of status 0, code NETWORK, that sending again could fix", async () => {
    const { service, api } = setup();
    service.offline = true;
    const e = await api.call("GET", "/v1/conversations").catch((x: unknown) => x);
    expect(e).toMatchObject({ status: 0, code: "NETWORK" });
  });

  it("gives a request that is never answered up after its time", async () => {
    const hang = (_url: unknown, init?: RequestInit) => new Promise<Response>((_, no) => init?.signal?.addEventListener("abort", () => no(new DOMException("aborted", "AbortError"))));
    const api = createApi(setup().site, { fetch: hang as typeof fetch });
    const failed = api.call("GET", "/v1/conversations").catch((x: unknown) => x);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 10);
    expect(await failed).toMatchObject({ status: 0, code: "NETWORK" });
  });

  it("says no answer when the site can't give it a session", async () => {
    const api = createApi({ session: () => Promise.reject(new Error("boom")) }, { fetch: setup().service.fetch });
    expect(await api.call("GET", "/v1/conversations").catch((x: unknown) => x)).toMatchObject({ status: 0, code: "NETWORK" });
  });
});
