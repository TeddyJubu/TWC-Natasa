// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { rememberSiteUrl } from "@/app/site-url";
import { ShareMenu } from "./ShareMenu";
import { SHARE_WORDS, shareTargets, shareWords } from "./share-link";

const set = (key: "share" | "clipboard", value: unknown) => Object.defineProperty(navigator, key, { value, configurable: true });
const POST = "https://club.example/feed?post=p1";
const ARTICLE = "https://club.example/articles/a-winter-list";
const q = encodeURIComponent;

beforeEach(() => { rememberSiteUrl("https://club.example/"); set("share", undefined); set("clipboard", undefined); });
afterEach(() => { cleanup(); rememberSiteUrl(undefined); });

const openMenu = async (kind: "post" | "article" = "post", path = "/feed?post=p1") => {
  render(<ShareMenu kind={kind} path={path} />);
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  return screen.findByRole("dialog", { name: "Share", hidden: true });
};

describe("ShareMenu", () => {
  it("lists Copy link and the six ways, each a plain link with the exact address", async () => {
    const menu = await openMenu();
    const rows = within(menu).getAllByRole("listitem", { hidden: true }).map((li) => li.textContent);
    expect(rows).toEqual(["Copy link", "WhatsApp (opens in a new tab)", "Facebook (opens in a new tab)", "X (opens in a new tab)", "LinkedIn (opens in a new tab)", "Email", "Text message"]);
    const message = SHARE_WORDS.post.message;
    const href = (name: RegExp) => within(menu).getByRole("link", { name, hidden: true }).getAttribute("href");
    expect(href(/^WhatsApp/)).toBe(`https://wa.me/?text=${q(`${message} ${POST}`)}`);
    expect(href(/^Facebook/)).toBe(`https://www.facebook.com/sharer/sharer.php?u=${q(POST)}`);
    expect(href(/^X/)).toBe(`https://x.com/intent/post?text=${q(message)}&url=${q(POST)}`);
    expect(href(/^LinkedIn/)).toBe(`https://www.linkedin.com/sharing/share-offsite/?url=${q(POST)}`);
    expect(href(/^Email/)).toBe(`mailto:?subject=${q(SHARE_WORDS.post.title)}&body=${q(`${message}\n\n${POST}`)}`);
    expect(href(/^Text message/)).toBe(`sms:?&body=${q(`${message} ${POST}`)}`);
  });

  it("opens the web ones in a new tab without handing over the page, and mail and text in the device's own app", async () => {
    const menu = await openMenu();
    for (const name of [/^WhatsApp/, /^Facebook/, /^X/, /^LinkedIn/]) {
      const link = within(menu).getByRole("link", { name, hidden: true });
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
    for (const name of [/^Email/, /^Text message/]) expect(within(menu).getByRole("link", { name, hidden: true }).getAttribute("target")).toBeNull();
  });

  it("says in one line that people need to be members and sign in", async () => {
    expect((await openMenu()).textContent).toContain("Only signed-in members who can see this post can open it.");
    cleanup();
    expect((await openMenu("article", "/articles/a-winter-list")).textContent).toContain("Members can read it. Anyone else may be asked to sign in.");
  });

  it("says whoever can open it when its writer chose, and how she can let more people in", async () => {
    render(<ShareMenu kind="post" audience="public" path="/posts/p1" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    const menu = await screen.findByRole("dialog", { name: "Share", hidden: true });
    expect(menu.textContent).toContain("Anyone with this link can open it, signed in or not.");
    expect(decodeURIComponent(within(menu).getByRole("link", { name: /^WhatsApp/, hidden: true }).getAttribute("href")!)).toBe("https://wa.me/?text=A post from The Women’s Collective. https://club.example/posts/p1");
    cleanup();
    render(<ShareMenu kind="post" audience="members" path="/feed?post=p1" hint="How to open it." />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    expect((await screen.findByRole("dialog", { name: "Share", hidden: true })).textContent).toContain("Any signed-in member can open it. How to open it.");
    expect([shareWords("article", "area").note, shareWords("article", "members").note, shareWords("article").note]).toEqual(["Only signed-in members who can see this article can open it.", SHARE_WORDS.article.note, SHARE_WORDS.article.note]);
  });

  it("copies the link and says so, and says where it is when it can't", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    set("clipboard", { writeText });
    const menu = await openMenu();
    fireEvent.click(within(menu).getByRole("button", { name: "Copy link", hidden: true }));
    expect((await within(menu).findByRole("status", { hidden: true })).textContent).toBe("Link copied.");
    expect(writeText).toHaveBeenCalledWith(POST);
    cleanup();
    set("clipboard", undefined);
    const again = await openMenu();
    fireEvent.click(within(again).getByRole("button", { name: "Copy link", hidden: true }));
    expect((await within(again).findByRole("status", { hidden: true })).textContent).toBe(`Couldn’t copy it here. The link is ${POST}`);
  });

  it("links an article by its own address", async () => {
    const menu = await openMenu("article", "/articles/a-winter-list");
    expect(within(menu).getByRole("link", { name: /^LinkedIn/, hidden: true }).getAttribute("href")).toBe(`https://www.linkedin.com/sharing/share-offsite/?url=${q(ARTICLE)}`);
    expect(within(menu).getByRole("link", { name: /^Email/, hidden: true }).getAttribute("href")).toContain(q(SHARE_WORDS.article.title));
  });

  it("uses the device's share sheet where there is one, with the fixed words, and keeps the menu one button away", async () => {
    const sheet = vi.fn(() => Promise.resolve());
    set("share", sheet);
    render(<ShareMenu kind="post" path="/feed?post=p1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Share" }));
    await waitFor(() => expect(sheet).toHaveBeenCalledWith({ title: SHARE_WORDS.post.title, text: SHARE_WORDS.post.message, url: POST }));
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More ways to share" }));
    expect(await screen.findByRole("link", { name: /^WhatsApp/, hidden: true })).toBeTruthy();
  });

  it("says nothing when the share sheet is closed, and opens the menu when it fails", async () => {
    set("share", vi.fn(() => Promise.reject(Object.assign(new Error("closed"), { name: "AbortError" }))));
    render(<ShareMenu kind="post" path="/feed?post=p1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Share" }));
    await new Promise((r) => setTimeout(r, 50)); // an absence has nothing to wait on
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    cleanup();
    set("share", vi.fn(() => Promise.reject(new Error("nope"))));
    render(<ShareMenu kind="post" path="/feed?post=p1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Share" }));
    // The menu hangs from the "More ways to share" button, which is its name.
    expect(await screen.findByRole("dialog", { name: "More ways to share", hidden: true })).toBeTruthy();
  });

  it("carries no member's name, post text or article words: the words are fixed", async () => {
    const menu = await openMenu();
    const everything = [menu.textContent, ...within(menu).getAllByRole("link", { hidden: true }).map((a) => decodeURIComponent(a.getAttribute("href")!))].join("\n");
    // The path holds an id and nothing else; the words around it are the site's own.
    expect(everything).not.toMatch(/Yuna|Park|Rosa|Wholesale/);
    for (const kind of ["post", "article"] as const) {
      const all = shareTargets(kind, "https://club.example/x").map((t) => decodeURIComponent(t.href)).join("\n");
      expect(all).toContain(SHARE_WORDS[kind].title.replace(/ in .*| from .*/, ""));
      expect(all).not.toMatch(/!/);
    }
    expect(SHARE_WORDS.post.title).toBe("A post in The Women’s Collective newsfeed");
    expect(SHARE_WORDS.article.title).toBe("An article from The Women’s Collective");
  });

  it("works from the keyboard: Enter opens it, the arrow keys move along the rows, Escape closes it and gives the focus back", async () => {
    render(<ShareMenu kind="post" path="/feed?post=p1" />);
    const trigger = screen.getByRole("button", { name: "Share" });
    trigger.focus();
    fireEvent.click(trigger); // a keyboard's Enter on a button is a click
    const menu = await screen.findByRole("dialog", { name: "Share", hidden: true });
    const copy = within(menu).getByRole("button", { name: "Copy link", hidden: true });
    copy.focus();
    fireEvent.keyDown(copy, { key: "ArrowDown" });
    expect(document.activeElement).toBe(within(menu).getByRole("link", { name: /^WhatsApp/, hidden: true }));
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toBe(within(menu).getByRole("link", { name: "Text message", hidden: true }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(copy);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { hidden: true })).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });
});
