// The error contract (audit A-25, task S-15): every refusal a browser sees is a status, a fixed code and a sentence,
// from the body-taking routes' respond() and from the server-function wrapper serve(), and nothing else of the error.
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Refusal, refusalAdapter } from "@/app/refusal";
import { apiNotFound } from "./api-notfound";
import { AccessError } from "./guard";
import { HttpError, publicError, respond } from "./request";

const headers = vi.hoisted(() => ({ fail: false }));
vi.mock("@tanstack/react-start/server", () => ({
  getRequestHeaders: () => {
    if (headers.fail) throw new Error("No request context at /opt/twc-natasa-releases/current/dist/server/server.js:1");
    return new Headers();
  },
}));
vi.mock("./auth.server", () => ({ getAuth: () => ({ api: { getSession: async () => null } }) }));
vi.mock("./db", () => ({ getDb: () => ({}) }));

const { serve } = await import("./context.server");

afterEach(() => {
  headers.fail = false;
  vi.restoreAllMocks();
});

/** A database constraint's own error, as node:sqlite throws it. */
function constraintError(sql: string): unknown {
  const db = new DatabaseSync(":memory:");
  db.exec(`pragma foreign_keys = on;
    create table hoods (slug text primary key);
    create table people (email text unique, hood text references hoods(slug), name text check (length(name) <= 3));
    insert into people (email, name) values ('a@example.test', 'Ann');`);
  try {
    db.exec(sql);
  } catch (error) {
    return error;
  } finally {
    db.close();
  }
  throw new Error("the statement was expected to fail");
}

const answer = async (error: unknown) => {
  const response = await respond(() => {
    throw error;
  });
  return { status: response.status, body: await response.json() };
};

describe("respond(): a body-taking route's refusal", () => {
  it.each([
    ["FORBIDDEN", new AccessError("Please sign in."), 403, "FORBIDDEN"],
    ["UNAUTHENTICATED", new AccessError("Please sign in.", 401), 401, "UNAUTHENTICATED"],
    ["BAD_REQUEST", new AccessError("Check the form.", 400), 400, "BAD_REQUEST"],
    ["NOT_FOUND", new AccessError("We couldn’t find that.", 404), 404, "NOT_FOUND"],
    ["CONFLICT", new AccessError("Already decided.", 409), 409, "CONFLICT"],
    ["CLOSED", new HttpError("This form is closed.", 410), 410, "CLOSED"],
    ["LENGTH_REQUIRED", new HttpError("Please send the upload again.", 411), 411, "LENGTH_REQUIRED"],
    ["TOO_LARGE", new HttpError("That’s too large to send.", 413), 413, "TOO_LARGE"],
    ["RATE_LIMITED", new HttpError("Too many tries.", 429), 429, "RATE_LIMITED"],
    ["UNAVAILABLE", new HttpError("Eve isn’t answering right now.", 502), 502, "UNAVAILABLE"],
    ["UNAVAILABLE", new HttpError("The newsletter isn’t available.", 503), 503, "UNAVAILABLE"],
  ])("%s answers its status, its status's code and its sentence", async (_name, error, status, code) => {
    expect(await answer(error)).toEqual({ status, body: { error: (error as Error).message, code } });
  });

  it("keeps a code the refusal names itself", async () => {
    expect(await answer(new HttpError("You already answered.", 409, "DUPLICATE"))).toEqual({
      status: 409,
      body: { error: "You already answered.", code: "DUPLICATE" },
    });
  });

  it.each([
    ["FOREIGN KEY", "insert into people (email, hood) values ('b@example.test', 'nowhere')", "UNKNOWN_REFERENCE"],
    ["UNIQUE", "insert into people (email) values ('a@example.test')", "DUPLICATE"],
    ["CHECK", "insert into people (email, name) values ('c@example.test', 'Annabel')", "INVALID"],
  ])("answers a %s constraint as a 400 with its own code and no SQL", async (_kind, sql, code) => {
    const { status, body } = await answer(constraintError(sql));
    expect(status).toBe(400);
    expect(body.code).toBe(code);
    expect(Object.keys(body).sort()).toEqual(["code", "error"]);
    expect(body.error).not.toMatch(/constraint|people|insert|FOREIGN|UNIQUE|CHECK/);
  });

  it("answers anything else 500 INTERNAL with the fixed sentence, logging the error once on the server", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { status, body } = await answer(new TypeError("Cannot read properties of undefined (reading 'id') at /opt/app/x.js"));
    expect({ status, body }).toEqual({ status: 500, body: { error: "Something went wrong. Please try again.", code: "INTERNAL" } });
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("a successful run is untouched: its JSON, or a 204 for nothing", async () => {
    expect(await (await respond(() => ({ ok: true }))).json()).toEqual({ ok: true });
    expect((await respond(() => undefined)).status).toBe(204);
  });

  it("an /api path that names no route answers in the same shape", async () => {
    const response = apiNotFound();
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Not found", code: "NOT_FOUND" });
  });
});

/** What crosses the server-function wire: what `refusalAdapter` (registered in start.ts) makes of the thrown error. */
function overTheWire(error: unknown) {
  expect(refusalAdapter.test(error)).toBe(true);
  const sent = refusalAdapter.toSerializable(error as Refusal);
  return { sent, received: refusalAdapter.fromSerializable(JSON.parse(JSON.stringify(sent))) };
}

const thrown = async (run: () => unknown) => {
  try {
    await serve(run);
  } catch (error) {
    return error;
  }
  throw new Error("serve() was expected to throw");
};

describe("serve(): a server function's refusal", () => {
  it("crosses as a Refusal with its sentence, status and code, and nothing else of the error", async () => {
    const { sent, received } = overTheWire(await thrown(() => {
      throw new AccessError("Admins only.");
    }));
    expect(sent).toEqual({ message: "Admins only.", status: 403, code: "FORBIDDEN" });
    expect(received).toBeInstanceOf(Refusal);
    expect({ message: received.message, status: received.status, code: received.code }).toEqual(sent);
  });

  it("an unexpected error crosses as 500 INTERNAL with the fixed sentence, never its message", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { sent } = overTheWire(await thrown(() => {
      throw new Error("SQLITE_BUSY: database is locked at /opt/twc-natasa-releases/current/dist/server/x.js:12");
    }));
    expect(sent).toEqual({ message: "Something went wrong. Please try again.", status: 500, code: "INTERNAL" });
  });

  it("a constraint keeps its own code across the wire", async () => {
    const { sent } = overTheWire(await thrown(() => {
      throw constraintError("insert into people (email) values ('a@example.test')");
    }));
    expect(sent).toMatchObject({ status: 400, code: "DUPLICATE" });
  });

  it("a failure reading the request's session is held to the same contract", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    headers.fail = true;
    const run = vi.fn();
    const { sent } = overTheWire(await thrown(run));
    expect(run).not.toHaveBeenCalled();
    expect(sent).toEqual({ message: "Something went wrong. Please try again.", status: 500, code: "INTERNAL" });
  });

  it("a result is returned as it is", async () => {
    await expect(serve(() => 42)).resolves.toBe(42);
  });

  it("the adapter takes only what publicError() returned, never an error merely shaped like a refusal", () => {
    expect(refusalAdapter.test(new Error("x"))).toBe(false);
    expect(refusalAdapter.test(new AccessError("Not through publicError."))).toBe(false);
    expect(refusalAdapter.test(Object.assign(new Error("SQLITE_BUSY at /opt/x.js"), { status: 500, code: "INTERNAL" }))).toBe(false);
    expect(refusalAdapter.test(publicError(new AccessError("Through publicError.")))).toBe(true);
    expect(refusalAdapter.test({ message: "x", status: 400, code: "BAD_REQUEST" })).toBe(false);
    expect(refusalAdapter.test(Object.assign(new Error("x"), { status: "400", code: "BAD_REQUEST" }))).toBe(false);
  });
});

describe("publicError()", () => {
  it("returns a refusal as it was thrown", () => {
    const error = new HttpError("Too many tries.", 429);
    expect(publicError(error)).toBe(error);
  });
});
