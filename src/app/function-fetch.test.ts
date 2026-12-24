// A server function's answer from something in front of the app (the proxy's page while the server restarts) is said in
// our words, never as its HTML or Start's "Invariant failed"; the app's own answers go through untouched.
import { afterEach, expect, it, vi } from "vitest";
import { functionFetch } from "./function-fetch";

afterEach(() => vi.unstubAllGlobals());
const answers = (response: Response) => vi.stubGlobal("fetch", vi.fn(async () => response));
const bare = (status: number) => { const r = new Response("x", { status }); r.headers.delete("content-type"); return r; };

it.each([
  ["a proxy's error page", () => new Response("<html><h1>502 Bad Gateway</h1></html>", { status: 502, headers: { "content-type": "text/html; charset=utf-8" } }), 502],
  ["an answer with no type", () => bare(502), 502],
  ["a page where a function's answer should be", () => new Response("<html></html>", { headers: { "content-type": "text/html" } }), 502],
])("%s is a refusal in our words", async (_what, make, status) => {
  answers(make());
  await expect(functionFetch("/_serverFn/x")).rejects.toMatchObject({ name: "Refusal", status, message: "Something went wrong. Please try again." });
});

it.each([["application/json", 200], ["text/plain; charset=utf-8", 500]])("the app's own %s answer passes as it is", async (type, status) => {
  const own = new Response("{}", { status, headers: { "content-type": type } });
  answers(own);
  expect(await functionFetch("/_serverFn/x")).toBe(own);
});
