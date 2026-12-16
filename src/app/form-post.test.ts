// No public form may put what she typed in the address: a `<form>` with no method is sent by GET when JavaScript is off
// or hasn't loaded, so her answers would sit in the URL, the history and every log on the way (Devin on #288).
// What the built server then answers is in test-built/server.test.ts.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isPagePost } from "./form-post";

const SRC = new URL("../", import.meta.url);
// Drawn only in the browser, for someone signed in (`_authenticated` is ssr: false, and these open on a click or an
// answer from the server): with no JavaScript there is no form to send. A form anywhere else needs its method.
const SIGNED_IN = [
  /^ui\/dialog\.tsx$/, // a dialog is only ever opened by a click
  /^routes\/_authenticated\//, /^features\/(account|admin|coffee|eve|feed|guestbook|introductions|leads|lexicon-ai|mail|market|rooms|weekly|zoom)\//,
  /^features\/(cal\/admin-ui|forms\/FormEditor|guest-invites\/AdminGuestWaiver)\.tsx$/,
];
const files = (readdirSync(SRC, { recursive: true }) as string[]).map((f) => f.replaceAll("\\", "/")).filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"));
const forms = files.flatMap((file) =>
  [...readFileSync(new URL(file, SRC), "utf8").matchAll(/<form\b([^>]*)/g)].map((m) => ({ file, post: /\bmethod="post"/.test(m[1]!) })));
const isPublic = (file: string) => !SIGNED_IN.some((p) => p.test(file));

describe("public forms", () => {
  it("post, every one of them, so nothing typed can land in the address", () => {
    expect(forms.filter((f) => isPublic(f.file)).length).toBeGreaterThan(15);
    expect(forms.filter((f) => isPublic(f.file) && !f.post).map((f) => f.file)).toEqual([]);
  });

  it("a post to a page is answered as one that didn't send; the API's and the functions' own are left alone", () => {
    const at = (pathname: string, method = "POST", handlerType = "router") => isPagePost({ handlerType, pathname, method });
    expect([at("/contact"), at("/f/host-a-table"), at("/"), at("/apiary")]).toEqual([true, true, true, true]);
    expect([at("/api/contact"), at("/API/Contact"), at("/api"), at("/contact", "GET"), at("/contact", "HEAD"), at("/_serverFn/x", "POST", "serverFn")]).toEqual(Array(6).fill(false));
  });
});
