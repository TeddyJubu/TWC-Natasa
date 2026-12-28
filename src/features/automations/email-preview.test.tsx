// @vitest-environment jsdom
// The builder's preview of an email: the mail drawn by the server in the layout it is sent in, with the reader's area and
// the screen's width to choose, and the plain sheet standing in until that answers or when it can't.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { chooseValue, renderWithQueries } from "@/test/dom";
import { Refusal } from "@/app/refusal";

const server = vi.hoisted(() => ({ calls: [] as unknown[], answer: null as null | ((data: unknown) => unknown) }));
vi.mock("@/features/automations/fns", async (orig) => {
  const { serverAnswer } = await import("@/test/fake-fns");
  const names = Object.keys(await orig<object>());
  return Object.fromEntries(names.map((name) => [name, async (opts?: { data?: unknown }) => {
    await serverAnswer();
    if (name !== "previewAutomationEmailFn" || !server.answer) throw new Error(`No answer for ${name}`);
    server.calls.push(opts?.data);
    return server.answer(opts?.data);
  }]));
});

import { EmailPreview } from "./EmailPreview";

afterEach(() => { cleanup(); server.calls = []; server.answer = null; });
const html = (hood: unknown) => ({ html: `<!doctype html><p>the mail for ${String(hood ?? "no area")}</p>` });
const frame = () => document.querySelector<HTMLIFrameElement>(".aut-mail-frame iframe");

describe("the email preview", () => {
  it("shows the plain sheet first, then the mail as the server draws it, sandboxed", async () => {
    server.answer = (d) => html((d as { hood?: string }).hood);
    renderWithQueries(<EmailPreview subject="Hello {{first_name}}" body="We’re glad." art="map-three" />);
    expect(screen.getByRole("figure", { name: "What she’ll see" }).textContent).toContain("Hello Maya");
    await waitFor(() => expect(frame()).not.toBeNull());
    expect(frame()!.getAttribute("srcdoc")).toContain("the mail for no area");
    expect(frame()!.hasAttribute("sandbox")).toBe(true);
    expect(frame()!.getAttribute("sandbox")).toBe("");
    expect(frame()!.title).toBe("The email, drawn as it is sent");
    expect(document.querySelector(".aut-mail-sheet")).toBeNull();
    expect(server.calls[0]).toEqual({ subject: "Hello {{first_name}}", body: "We’re glad.", art: "map-three" });
  });

  it("asks again for the area she picks, and widens the frame for a computer", async () => {
    server.answer = (d) => html((d as { hood?: string }).hood);
    renderWithQueries(<EmailPreview subject="Hello" body="Hi" />);
    await waitFor(() => expect(frame()).not.toBeNull());
    chooseValue(screen.getByRole("combobox", { name: "Reader lives in" }), "wq");
    await waitFor(() => expect(frame()!.getAttribute("srcdoc")).toContain("the mail for wq"));
    expect(server.calls.at(-1)).toMatchObject({ hood: "wq" });
    expect(document.querySelector(".aut-mail-frame")!.classList.contains("is-wide")).toBe(false);
    chooseValue(screen.getByRole("combobox", { name: "Seen on" }), "computer");
    await waitFor(() => expect(document.querySelector(".aut-mail-frame")!.classList.contains("is-wide")).toBe(true));
    chooseValue(screen.getByRole("combobox", { name: "Reader lives in" }), "");
    await waitFor(() => expect(frame()!.getAttribute("srcdoc")).toContain("no area"));
  });

  it("keeps the plain sheet when the server refuses, with no picker for what can't be drawn", async () => {
    server.answer = () => { throw new Refusal("Please sign in.", 401, "UNAUTHORIZED"); };
    renderWithQueries(<EmailPreview subject="Hello" body="Hi there." />);
    await waitFor(() => expect(server.calls.length).toBe(1));
    expect(frame()).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Reader lives in" })).toBeNull();
    expect(screen.getByRole("figure", { name: "What she’ll see" }).textContent).toContain("Hi there.");
  });
});
