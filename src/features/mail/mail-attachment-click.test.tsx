// @vitest-environment jsdom
// /admin/mail: clicking an attachment is a plain same-origin download link, not intercepted by script.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";

vi.mock("@/features/mail/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/admin/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/app/layout/unsaved-guard", () => ({ useUnsavedGuard: () => undefined }));
vi.mock("@/app/layout/confirm", async (orig) => ({ ...(await orig<object>()), askConfirm: vi.fn(async () => true) }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { MailPanel } from "./MailPanel";

const CLUB = ["info@thewomenscollective.club"];
const summary = {
  id: "b", threadId: "t-b", threadCount: 1, from: "Rosa Diaz <rosa@x.test>", to: "info@thewomenscollective.club", subject: "About b",
  at: "2026-12-08T10:00:00.000Z", unread: false, inbox: true, sent: false, starred: false, spam: false, trash: false, attachments: true,
};
const detail = {
  ...summary, cc: "", replyTo: "rosa@x.test", replyAllCc: [], text: "Text of b", link: "https://mail.google.com/mail/?authuser=x#all/t-b",
  club: "info@thewomenscollective.club", replyFrom: "info@thewomenscollective.club",
  files: [{ part: "1", name: "cv.pdf", size: 120_000, type: "application/pdf" }],
};
const overview = {
  account: "club.owner@gmail.test", club: CLUB, senders: CLUB, connected: true, syncedAt: "2026-12-08T12:00:00.000Z", error: null,
  messages: [summary], more: false, fetching: null,
  counts: {
    inbox: { total: 1, unread: 0 }, starred: { total: 0, unread: 0 }, sent: { total: 0, unread: 0 }, archived: { total: 0, unread: 0 },
    all: { total: 1, unread: 0 }, spam: { total: 0, unread: 0 }, trash: { total: 0, unread: 0 },
  },
};

beforeEach(() => {
  fake.reset();
  window.history.replaceState(null, "", "/admin/mail");
  delete (window as { matchMedia?: unknown }).matchMedia;
});
afterEach(() => {
  cleanup();
  fake.reset();
});

describe("mail attachment download click", () => {
  it("clicks the attachment link straight to the attachment route with download, with no script preventing it", async () => {
    renderWithQueries(<MailPanel />, [[["admin", "mail", { view: "inbox", threads: true }], overview]]);
    fake.results = [{ threadId: "t-b", subject: "About b", link: "https://mail.google.com/mail/?authuser=x#all/t-b", messages: [detail] }];
    fireEvent.click(screen.getByRole("button", { name: /Rosa Diaz/ }));
    const article = await screen.findByRole("article", { name: "About b" });
    const link = within(article).getByRole("link", { name: "cv.pdf" });
    const seen: { href: string; download: boolean; prevented: boolean }[] = [];
    link.addEventListener("click", (event) => {
      const anchor = event.currentTarget as HTMLAnchorElement;
      seen.push({ href: anchor.getAttribute("href")!, download: anchor.hasAttribute("download"), prevented: event.defaultPrevented });
      event.preventDefault();
    });
    fireEvent.click(link);
    expect(seen).toEqual([{ href: "/api/gmail/attachment/b/1", download: true, prevented: false }]);
  });
});
