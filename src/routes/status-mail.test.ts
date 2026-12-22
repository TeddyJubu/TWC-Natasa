// /status/mail's route handlers: the outbox deep check answers 200 ok or 503 stuck, with status-only headers.
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ value: "ok" as "ok" | "stuck" }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/outbox", () => ({ outboxHealth: () => state.value }));

import { Route } from "./status.mail";

const handlers = (Route.options.server as {
  handlers: { GET: () => Promise<Response>; HEAD: () => Promise<Response> };
}).handlers;

afterEach(() => { state.value = "ok"; });

describe("/status/mail route handler", () => {
  it("answers GET ok with 200 and status-only headers", async () => {
    state.value = "ok";
    const response = await handlers.GET();
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
  });

  it("answers HEAD ok with 200 and no body", async () => {
    state.value = "ok";
    const response = await handlers.HEAD();
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
  });

  it("answers stuck with 503 for GET and HEAD", async () => {
    state.value = "stuck";
    const get = await handlers.GET();
    expect(get.status).toBe(503);
    expect(await get.text()).toBe("stuck");
    const head = await handlers.HEAD();
    expect(head.status).toBe(503);
    expect(await head.text()).toBe("");
  });
});
