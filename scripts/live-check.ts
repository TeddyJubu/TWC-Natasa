#!/usr/bin/env node
/**
 * The after-deploy check (docs/LAUNCH.md, "After every deploy: the live check"): one Chromium walk of the live site,
 * public pages first, then, with a test member, the signed-in ones. It asserts what a visitor and a member see, takes a
 * screenshot of each step and stops at the first failed assertion, naming the step, with exit code 1.
 *
 * Usage: BASE_URL=https://new.thewomenscollective.club node --experimental-strip-types scripts/live-check.ts
 *   PIN_COOKIE_NAME, PIN_COOKIE_VALUE  while the preview PIN is on: the twc_pin cookie, set on BASE_URL's host.
 *   MEMBER_EMAIL, MEMBER_PASSWORD      an approved member made for the run (no admin role, no second factor), deleted
 *                                      after it; without them only the public pages are walked.
 *   OUT_DIR                            where screenshots and results.json go (default live-check-out).
 *   CHROMIUM_PATH                      the Chromium or Chrome to run (default: Playwright's own download).
 *   LIVE_CHECK_ORIGIN                  only to try the script on a local build: its APP_URL, which it checks Origin against and writes into links.
 *
 * It changes only what it puts back: three Lexicon answers are saved and restored, one market listing is added and
 * removed; on a failure the undo still runs, and results.json says whether it did. Never prints a cookie or password.
 */
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import {
  ACCESS_CHECKS, archPrices, checkCalendarFeed, type Config, LEXICON_FIELDS, planLinks, readConfig, results, Runner, secretsOf, type Step, ZIP,
} from "./live-check-core.ts";

function check(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** The public walk. */
export function publicSteps(page: Page, base: URL, site: string = base.origin): Step[] {
  const go = (path: string) => page.goto(new URL(path, base).href, { waitUntil: "networkidle" });
  const archCheck = async () => {
    for (const p of archPrices()) {
      const arch = page.locator(".twc-arch").filter({ has: page.getByRole("heading", { name: p.tier, exact: true }) });
      check(await arch.count() === 1, `No arch headed ${p.tier}`);
      const [amount, per] = [await arch.locator(".twc-arch__amt").innerText(), await arch.locator(".twc-arch__per").innerText()];
      check(amount.trim() === p.amount && per.trim() === p.per, `${p.tier} shows ${amount} ${per}, expected ${p.amount} ${p.per}`);
    }
  };
  const zipSearch = async () => {
    await page.getByRole("search", { name: "Find your constellation" }).getByLabel("Your zip code").fill(ZIP.zip);
    await page.getByRole("search", { name: "Find your constellation" }).getByRole("button", { name: "Find" }).click();
    await page.getByText(`${ZIP.zip} is in ${ZIP.constellation}.`).waitFor();
  };
  return [
    { name: "membership: prices", run: async () => {
      await go("/membership");
      check(await page.getByRole("group", { name: "Billing" }).count() === 0, "The arches still have a Monthly / Yearly switch");
      await archCheck();
    } },
    { name: "join: zip lookup", run: async () => {
      await go("/join");
      await zipSearch();
      await page.getByRole("link", { name: `Join ${ZIP.constellation}` }).click();
      await page.waitForURL((u) => u.pathname === "/join" && u.searchParams.get("area") === ZIP.area);
    } },
    { name: "join: plan step", run: async () => {
      const region = page.getByRole("region", { name: "Choose your plan" });
      await region.waitFor();
      for (const p of planLinks()) check(await region.getByRole("link", { name: p.starts }).count() === 1, `No plan link "${p.starts}…"`);
      const member = planLinks().find((p) => p.id === "member")!;
      await region.getByRole("link", { name: member.starts }).click();
      await page.waitForURL((u) => u.searchParams.get("plan") === "member" && u.searchParams.get("area") === ZIP.area);
      await page.getByRole("list", { name: "Steps to join" }).getByText(member.name, { exact: true }).first().waitFor();
      await page.getByText(/^Section 1 of \d+/).first().waitFor();
    } },
    { name: "constellations: zip search", run: async () => {
      await go("/constellations");
      await page.getByRole("heading", { name: "Five Constellations" }).waitFor();
      await zipSearch();
      await page.getByRole("link", { name: `Join ${ZIP.constellation}` }).waitFor();
    } },
    { name: "events: list", run: async () => {
      await go("/events");
      const items = page.getByRole("region", { name: "Upcoming events" }).getByRole("listitem");
      const n = await items.count();
      if (n === 0) {
        await page.getByText(/no upcoming|nothing on the calendar|no events/i).first().waitFor();
        return "no upcoming events";
      }
      return `${n} upcoming`;
    } },
    { name: "calendar.ics: parses", run: async () => {
      const response = await page.context().request.get(new URL("/calendar.ics", base).href);
      check(response.status() === 200, `/calendar.ics answered ${response.status()}`);
      check(response.headers()["content-type"] === "text/calendar; charset=utf-8", `/calendar.ics is ${response.headers()["content-type"]}`);
      return checkCalendarFeed(await response.text(), site);
    } },
    { name: "events: one of each access kind", run: async () => {
      // One event that isn't cancelled (a cancelled one's page has no access facts) per kind, found by its tag's exact
      // text (a title may name another kind), paging with Show more until every kind is found or the list ends.
      const items = page.getByRole("region", { name: "Upcoming events" }).getByRole("listitem");
      const found = new Map<string, string>();
      for (;;) {
        for (const a of ACCESS_CHECKS) {
          if (found.has(a.kind)) continue;
          const item = items.filter({ has: page.getByText(a.tag, { exact: true }) }).filter({ hasNot: page.getByText("Cancelled", { exact: true }) }).first();
          if (await item.count()) found.set(a.kind, (await item.getByRole("heading").getByRole("link").getAttribute("href")) ?? "");
        }
        const more = page.getByRole("button", { name: "Show more" });
        if (found.size === ACCESS_CHECKS.length || !(await more.count())) break;
        const shown = await items.count();
        await more.click();
        for (let t = 0; (await items.count()) <= shown; t++) {
          check(t < 60, "Show more added no events");
          await page.waitForTimeout(250);
        }
      }
      const seen: string[] = [];
      for (const a of ACCESS_CHECKS) {
        const href = found.get(a.kind);
        if (!href) continue;
        await go(href);
        const aside = page.getByRole("complementary", { name: "Are you coming?" });
        await aside.getByText("Who it’s for").waitFor();
        await aside.getByText(a.detail).first().waitFor();
        seen.push(a.kind);
      }
      return seen.length ? `checked ${seen.join(", ")}` : "no event says who it is for";
    } },
  ];
}

/** The signed-in walk; `r` holds the undo actions. `site` is the origin the app writes into its links (APP_URL): BASE_URL's own, except on a local try. */
/** The cover's buttons on another member's profile, in the design's order (DESIGN.md "Profile"); Sign the guestbook joins
 *  them only for a reader who may write in it. */
export const COVER_BUTTONS = ["Ask for an introduction", "Sign the guestbook", "Book a coffee", "Share"] as const;

/** Waits until `locator`'s text matches `pattern`. */
async function expectText(locator: Locator, pattern: RegExp, message: string) {
  await locator.page().waitForFunction(([el, source]) => new RegExp(source).test((el?.textContent ?? "").trim()), [await locator.elementHandle(), pattern.source] as const, { timeout: 15_000 })
    .catch(() => { throw new Error(message); });
}

/**
 * What an event page's Bring a guest shows once its reads have settled, which is the server's answer as drawn: nothing
 * ("off": no waiver written, an event that takes no guest), "locked" (the plan that has it), "open" (the form, checked
 * but never sent) or "invited".
 */
export async function bringAGuestOn(page: Page): Promise<"off" | "locked" | "open" | "invited"> {
  await page.waitForLoadState("networkidle");
  const section = page.getByRole("region", { name: "Bring a guest" });
  if (!(await section.count())) return "off";
  const form = section.getByRole("form", { name: "Invite a guest" });
  if (await form.count()) {
    for (const label of ["Her name", "Her email"]) check(await form.getByLabel(label, { exact: true }).count() === 1, `The guest form has no "${label}" field`);
    check(await form.getByRole("button", { name: "Send her invitation" }).count() === 1, "The guest form has no Send her invitation button");
    return "open";
  }
  return (await section.getByRole("status").count()) ? "invited" : "locked";
}

export function memberSteps(page: Page, base: URL, member: NonNullable<Config["member"]>, r: Runner, site: string = base.origin): Step[] {
  const go = (path: string) => page.goto(new URL(path, base).href, { waitUntil: "networkidle" });
  const stamp = `live-check ${new Date().toISOString().slice(0, 16)}`;
  let name = "";
  const lexicon = () => page.getByRole("region", { name: "Your lexicon" });
  const card = (scope: Locator) => scope.getByRole("article").first();
  const field = (label: string) => lexicon().getByLabel(label, { exact: true });
  /** Each question's field stands in its row, there to type in; her answers may still be on their way, so wait for it. */
  const openRows = async () => { for (const l of LEXICON_FIELDS) await field(l).waitFor(); };
  /** Leaving a row saves it (owner's request, 2026-12-21): blur, then wait until the bar is neither unsaved nor saving. */
  const settle = async () => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await lexicon().getByText("Unsaved lexicon changes").first().waitFor({ state: "hidden" });
    await lexicon().getByRole("button", { name: "Saving…" }).waitFor({ state: "hidden" });
  };
  /** A prompt's "Show on my card" box, there only while the prompt has an answer (Currently has none). */
  const pick = (label: string) => field(label).locator("xpath=ancestor::div[contains(concat(' ', @class, ' '), ' grid ')][1]").getByRole("checkbox", { name: /^Show on my card/ });
  const saveLexicon = async (values: Record<string, string>, picks: Record<string, boolean> = {}) => {
    await openRows();
    // One question at a time, each saved as she leaves it, so a card pick never goes out before its answer.
    for (const label of new Set([...Object.keys(values), ...Object.keys(picks)])) {
      let changed = false;
      const v = values[label];
      if (v !== undefined && (await field(label).inputValue()) !== v) { await field(label).fill(v); changed = true; }
      const want = picks[label];
      const box = pick(label);
      // A box that isn't there (no answer) or can't be ticked (three answers picked already) is left as it is.
      if (want !== undefined && (await box.count()) && (await box.isChecked()) !== want && !(want && await box.isDisabled())) { await box.setChecked(want); changed = true; }
      if (changed) await settle();
    }
  };
  const readLexicon = async () => { await openRows(); return Object.fromEntries(await Promise.all(LEXICON_FIELDS.map(async (l) => [l, await field(l).inputValue()] as const))); };
  const readPicks = async () => { await openRows(); return Object.fromEntries(await Promise.all(LEXICON_FIELDS.map(async (l) => [l, (await pick(l).count()) > 0 && await pick(l).isChecked()] as const))); };
  /** How many answers are picked for her card: a closed row says so in words, an open one by its box. */
  const pickedCount = async () => await lexicon().getByText("On your card", { exact: true }).count() + await lexicon().getByRole("checkbox", { name: /^Show on my card/, checked: true }).count();
  /**
   * Whether her card has a back, from what the server holds for her as /account shows it after a load: an answer she
   * picked for her card, her Looking for, or a Business member's promotion (src/features/directory/LexiconCard.tsx).
   */
  const ownCardHasBack = async (dialog: Locator) => {
    const business = await card(dialog).getByRole("img", { name: "Business member" }).count() > 0;
    const answered = async (label: string) => {
      const f = lexicon().getByLabel(label, { exact: true }).or(lexicon().getByLabel(`★ ${label}`, { exact: true })).first();
      return (await f.count()) > 0 && (await f.inputValue()) !== "";
    };
    return await pickedCount() > 0 || await answered("What are you looking for right now?") || (business && await answered("Your current promotion"));
  };
  const openOwnCard = async () => {
    await page.getByRole("button", { name: "View directory card" }).first().click();
    const dialog = page.getByRole("dialog", { name });
    await dialog.waitFor();
    return dialog;
  };
  const closeOwnCard = async (dialog: Locator) => {
    await dialog.getByRole("button", { name: "Close your directory card" }).click();
    await dialog.waitFor({ state: "hidden" });
  };
  const market = () => page.getByRole("region", { name: "Your market" });
  /** Waits for her market to load (its "N of M listings" line), so a listing missing from it means gone, not unread. */
  const marketLoaded = () => market().getByText(/^\d+ of \d+ listings$/).waitFor().catch(() => {
    throw new Error("Her market did not load on /account");
  });
  const removeListing = async (title: string) => {
    if (!page.url().endsWith("/account")) await go("/account");
    await marketLoaded();
    const row = market().getByRole("list", { name: "Your listings" }).getByRole("listitem").filter({ hasText: title });
    if (!(await row.count())) return;
    await row.getByRole("button", { name: "Remove" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove listing" }).click();
    await row.waitFor({ state: "detached" });
  };
  /** Waits until the card has stopped turning (0.6 s): mid-turn a click lands beside the button it aims at, and the card stays as it is. */
  const settled = (c: Locator) => c.evaluate(async (el) => { await Promise.allSettled((el.querySelector(".lex-inner")?.getAnimations() ?? []).map((a) => a.finished)); });
  /** Turns the card over and back; `shows` is text its back must carry. */
  const turn = async (scope: Locator, shows: string[] = []) => {
    const c = card(scope);
    const who = (await c.getAttribute("aria-label")) ?? "";
    const first = who.split(" ")[0];
    check(await c.getAttribute("data-flipped") === null, `${who}'s card opens turned over`);
    await c.getByRole("button", { name: `Read ${first}’s lexicon` }).click();
    await page.waitForFunction((el) => el?.hasAttribute("data-flipped"), await c.elementHandle());
    await settled(c);
    check(await c.locator(".lex-front").getAttribute("inert") !== null, "The front stays live while the back shows");
    const back = ((await c.locator(".lex-back").textContent()) ?? "").replace(/\s+/g, " ");
    for (const s of shows) check(back.includes(s), `${who}'s card back doesn't show “${s}”`);
    await c.getByRole("button", { name: `Turn ${first}’s card back` }).click();
    await page.waitForFunction((el) => !el?.hasAttribute("data-flipped"), await c.elementHandle());
    await settled(c);
    return who;
  };
  let profilePath = "";
  return [
    { name: "sign in", run: async () => {
      await go("/auth");
      await page.getByLabel("Email").fill(member.email);
      await page.getByLabel("Password", { exact: true }).fill(member.password);
      await page.getByRole("button", { name: "Log in", exact: true }).click();
      await page.waitForURL((u) => u.pathname === "/account", { timeout: 20_000 }).catch(() => {
        throw new Error("Signing in did not reach /account: check the test member's address, password and approval (and that she has no second factor)");
      });
      await page.waitForLoadState("networkidle");
      // The address changes before the page does: her name is the h1 once her own page is drawn, not the sign-in page's.
      await lexicon().waitFor();
      name = (await page.getByRole("heading", { level: 1 }).innerText()).trim();
    } },
    { name: "account: welcome", run: async () => {
      const welcome = page.getByRole("region", { name: "You’re in" });
      if (await welcome.count()) {
        await welcome.getByRole("link", { name: "Open visibility" }).waitFor();
        return "shown";
      }
      const listed = await page.getByRole("switch", { name: /in the member directory/ }).isChecked();
      check(listed, "No welcome, yet her card is not in the directory");
      return "not shown: her card is already in the directory";
    } },
    { name: "account: lexicon save, card and reload", run: async () => {
      const before = await readLexicon();
      const beforePicks = await readPicks();
      r.undo("lexicon answers", async () => { await go("/account"); await saveLexicon(before, beforePicks); });
      const trial = Object.fromEntries(LEXICON_FIELDS.map((l, i) => [l, `${stamp} ${i + 1}`]));
      // Her two prompt answers are picked for her card too, so its back has them whatever she had before.
      await saveLexicon(trial, Object.fromEntries(LEXICON_FIELDS.map((l) => [l, true])));
      await page.reload({ waitUntil: "networkidle" });
      const after = await readLexicon();
      for (const l of LEXICON_FIELDS) check(after[l] === trial[l], `"${l}" reads back "${after[l]}" after reload`);
      const picked = Object.entries(await readPicks()).filter(([, p]) => p).map(([l]) => l);
      check(picked.length > 0 || await pickedCount() > 0, "Nothing is picked for her card after saving her answers with Show on my card");
      // Saved answers picked for her card give it a back: it turns and shows them (none picked here means she has three).
      const dialog = await openOwnCard();
      check(await ownCardHasBack(dialog), "With her answers picked for her card, the page says her card has no back");
      await turn(dialog, picked.map((l) => trial[l]!));
      await closeOwnCard(dialog);
      await r.undoNow();
      await page.reload({ waitUntil: "networkidle" });
      const restored = await readLexicon();
      for (const l of LEXICON_FIELDS) check(restored[l] === before[l], `"${l}" was not put back`);
      const restoredPicks = await readPicks();
      for (const l of LEXICON_FIELDS) check(restoredPicks[l] === beforePicks[l], `"${l}"'s Show on my card was not put back`);
      return `3 answers saved and read back, ${picked.length} on her card's back, all put back`;
    } },
    { name: "account: market add and remove", run: async () => {
      await go("/account");
      const title = `${stamp} listing`;
      await market().getByRole("button", { name: "Add a listing" }).click();
      const form = market().getByRole("form", { name: "New listing" });
      await form.getByLabel("Title", { exact: true }).fill(title);
      await form.getByRole("button", { name: "Save listing" }).click();
      r.undo("market listing", () => removeListing(title));
      await market().getByRole("list", { name: "Your listings" }).getByRole("listitem").filter({ hasText: title }).waitFor();
      await page.reload({ waitUntil: "networkidle" });
      await market().getByRole("list", { name: "Your listings" }).getByRole("listitem").filter({ hasText: title }).waitFor();
      await r.undoNow();
      await page.reload({ waitUntil: "networkidle" });
      await marketLoaded();
      check(await market().getByText(title).count() === 0, "The listing is still there after Remove");
    } },
    { name: "account: weekly question", run: async () => {
      const week = page.getByRole("region", { name: "This week’s question" });
      await week.waitFor();
      if (await week.getByText("No question this week").count()) return "no question this week";
      return `"${(await week.getByRole("heading", { level: 4 }).innerText()).trim()}"`;
    } },
    { name: "account: directory card", run: async () => {
      // What her card must show follows from what she has saved: a back to turn, or (nothing picked, no Looking for)
      // the front alone with Learn more, and the back's absence is the pass.
      const dialog = await openOwnCard();
      const back = await ownCardHasBack(dialog);
      if (back) await turn(dialog);
      else {
        const c = card(dialog);
        check(await c.getByRole("button", { name: /lexicon$|^Turn over/ }).count() === 0, "Her card offers a turn with nothing for its back");
        check(await c.getAttribute("data-flipped") === null, "Her card with no back shows turned over");
        await c.getByRole("link", { name: /^Learn more about / }).waitFor();
      }
      await closeOwnCard(dialog);
      return back ? "turned: it has a back" : "front only: nothing on her card's back yet";
    } },
    { name: "directory: a profile opens", run: async () => {
      await go("/directory");
      const list = page.getByRole("list", { name: "Members", exact: true });
      // On the Member plan she reads her own constellation's members only (src/server/reach.ts): with none of them listed,
      // or no neighborhood chosen yet, the page says so, and the profile steps follow her own page instead.
      const alone = page.getByText(/^(Choose your neighborhood first|No constellation where you are yet|No one is listed yet\.)$/);
      await list.or(alone).first().waitFor();
      const others = list.getByRole("article").filter({ has: page.getByRole("button", { name: /^View profile/ }) }).and(page.locator(`:not([aria-label=${JSON.stringify(name)}])`));
      const count = Math.min(await others.count(), 8);
      if (!count) {
        const why = await alone.count() ? (await alone.first().innerText()).trim() : "she is the only one listed in her constellation";
        await go("/account");
        const dialog = await openOwnCard();
        profilePath = new URL((await card(dialog).getByRole("link", { name: /^Learn more about / }).first().getAttribute("href")) ?? "", base).pathname;
        await closeOwnCard(dialog);
        return `no other member to open (${why}); following her own page`;
      }
      // The profile steps follow the first member whose dialog has facts in it: a Guest's has none, and her page is a
      // cover with no book. Failing that, the first of the eight whose page has one.
      const hrefs: string[] = [];
      for (let i = 0; i < count; i++) {
        const who = (await others.nth(i).getAttribute("aria-label")) ?? "";
        await others.nth(i).getByRole("button", { name: /^View profile/ }).click();
        const dialog = page.getByRole("dialog", { name: who, exact: true });
        await dialog.waitFor();
        hrefs.push(new URL((await dialog.getByRole("link", { name: /^Learn more about / }).getAttribute("href")) ?? "", base).pathname);
        const facts = await dialog.locator("dt").count();
        await dialog.getByRole("button", { name: "Close", exact: true }).click();
        await dialog.waitFor({ state: "hidden" });
        if (facts) {
          profilePath = hrefs.at(-1)!;
          return `${who}'s profile opened and closed`;
        }
      }
      for (const href of hrefs) {
        await go(href);
        if (await page.getByRole("navigation", { name: /pages$/ }).count()) {
          profilePath = href;
          return `no profile on the page has facts in it; following ${href}, a page with a book`;
        }
      }
      throw new Error(`None of the directory's first ${count} profiles has facts in it, and none of their pages has a book`);
    } },
    { name: "profile: pages", run: async () => {
      check(profilePath.startsWith("/members/"), `No profile link in the directory's dialog (${profilePath})`);
      await go(profilePath);
      const index = page.getByRole("navigation", { name: /pages$/ }).getByRole("link");
      const empty = page.getByText("Your book is empty.", { exact: false }); // her own page, before she has written any
      await index.first().or(empty).first().waitFor();
      if (await empty.count()) return "her own page, nothing written yet";
      const names: string[] = [];
      for (const link of await index.all()) {
        const label = ((await link.textContent()) ?? "").trim().replace(/^\d+\s*/, "");
        const anchor = (await link.getAttribute("href")) ?? "";
        check(/^#[a-z-]+$/.test(anchor) && await page.locator(anchor).count() === 1, `The index's ${label} leads nowhere (${anchor})`);
        names.push(label);
      }
      check(names.length > 1, "The profile shows no pages");
      return names.join(", ");
    } },
    { name: "profile: share", run: async () => {
      await page.getByRole("button", { name: "Share", exact: true }).first().click();
      const dialog = page.getByRole("dialog", { name: /^Share .* profile$/ });
      await dialog.waitFor();
      const link = await dialog.getByLabel("Profile link").inputValue();
      const expected = new URL(profilePath, site).href;
      check(link === expected, `The profile link reads ${link}, expected ${expected}`);
      await dialog.getByRole("img", { name: `QR code for ${link}` }).waitFor();
      await dialog.getByRole("button", { name: "Close" }).click();
      await dialog.waitFor({ state: "hidden" });
    } },
    { name: "profile: cover buttons", run: async () => {
      const cover = page.getByRole("region").filter({ has: page.getByRole("heading", { level: 1 }) }).first();
      if (await page.getByRole("link", { name: "Back to editing" }).count()) return "her own profile: no buttons for another member";
      const labels = await cover.locator("a, button").evaluateAll((els) => els.map((e) => (e.textContent ?? "").replace(/\s+/g, " ").trim()));
      const order = labels.filter((l) => (COVER_BUTTONS as readonly string[]).includes(l));
      const expected = COVER_BUTTONS.filter((b) => b !== "Sign the guestbook" || order.includes(b));
      check(order.join(" · ") === expected.join(" · "), `The cover's buttons read ${order.join(" · ") || "nothing"}, expected ${expected.join(" · ")}`);
      // Book a coffee opens its dialog; it is closed with Cancel, so nothing is sent.
      await cover.getByRole("button", { name: "Book a coffee", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: /^Coffee with .+\?$/ });
      await dialog.waitFor();
      await dialog.getByLabel(/^A line for /).waitFor();
      check(await dialog.getByRole("button", { name: "Ask for a coffee" }).count() === 1, "The coffee dialog has no Ask for a coffee button");
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await dialog.waitFor({ state: "hidden" });
      return order.join(" · ");
    } },
    { name: "profile: articles and badges", run: async () => {
      const cover = page.getByRole("region").filter({ has: page.getByRole("heading", { level: 1 }) }).first();
      const lists = cover.getByRole("list", { name: "Badges" });
      let badges = 0;
      for (const list of await lists.all()) {
        const items = (await list.getByRole("listitem").allTextContents()).map((t) => t.trim());
        check(items.length >= 1 && items.length <= 3 && new Set(items).size === items.length, `The cover's badges read ${items.join(", ")}: one to three, each once`);
        badges = Math.max(badges, items.length);
      }
      // Her articles are a section of their own, there only when she has some (or their read failed).
      await page.waitForLoadState("networkidle");
      check(!(await page.getByText("Articles couldn’t load.").count()), "Her articles couldn’t load");
      const n = await page.getByRole("region", { name: "Articles", exact: true }).getByRole("listitem").count();
      return `${badges} badges; ${n ? `${n} articles` : "no articles"}`;
    } },
    { name: "event: bring a guest", run: async () => {
      await go("/events");
      const first = page.getByRole("region", { name: "Upcoming events" }).getByRole("listitem").getByRole("link").first();
      if (!(await first.count())) return "no upcoming event to open";
      await go(new URL((await first.getAttribute("href")) ?? "", base).pathname);
      await page.getByRole("heading", { level: 1 }).waitFor();
      return `${new URL(page.url()).pathname}: ${await bringAGuestOn(page)}`;
    } },
    { name: "account: billing", run: async () => {
      await go("/account/billing");
      await page.getByRole("heading", { level: 1, name: "Your membership payments" }).waitFor();
      const closed = page.getByText("Membership payments aren’t open yet. Nothing is charged.");
      const standing = page.getByText(/^Your (membership|last payment|first payment|card is saved|plan is waiting)|^You have no membership payment/);
      await closed.or(standing).first().waitFor();
      if (await closed.count()) return "payments off: “Membership payments aren’t open yet. Nothing is charged.”";
      return `payments on: “${(await standing.first().innerText()).trim()}”`;
    } },
    { name: "feed: composer", run: async () => {
      await go("/feed");
      await page.getByRole("heading", { level: 1, name: "The feed" }).waitFor();
      const composer = page.getByRole("form", { name: "Write a post" });
      const posts = page.locator("article.air-entry");
      await posts.or(page.getByText(/^Nothing posted yet$/)).first().waitFor();
      const locked = await page.locator(".twc-notice").count();
      check(await composer.count() === 1 || locked > 0, "The feed has neither the composer nor the words that say why not");
      const looking = page.getByRole("article", { name: /^Looking for from / });
      const n = await looking.count();
      if (n) check((await looking.first().locator(".twc-flag").innerText()).trim() === "Looking for", "A Looking-for post isn’t flagged Looking for");
      return `${locked ? "composer locked" : "composer"}; ${await posts.count()} posts${n ? `, ${n} Looking for` : ", none Looking for"}`;
    } },
    { name: "calendar: member view", run: async () => {
      await go("/calendar");
      const title = page.getByRole("heading", { level: 1 });
      await expectText(title, /^[A-Z][a-z]+, \d{4}$/, "The calendar names no month");
      const events = page.getByRole("heading", { level: 2, name: /^Events in / });
      const empty = page.getByText(/^No events in /);
      await events.or(empty).first().waitFor();
      check(!(await page.getByText("We couldn’t load the calendar right now.").count()), "The calendar couldn’t load");
      // Only looked for, never pressed: its dialog is where she makes her private link.
      check(await page.getByRole("button", { name: "Add to my calendar" }).count() === 1, "No “Add to my calendar” on a member’s calendar");
      return `${(await title.innerText()).trim()}: ${(await events.count()) ? "events listed" : (await empty.first().innerText()).trim()}`;
    } },
    { name: "sign out", run: async () => {
      await go("/account");
      await page.getByRole("button", { name: /account menu$/ }).click();
      await page.getByRole("navigation", { name: "My account" }).getByRole("button", { name: "Sign out" }).click();
      await page.waitForURL((u) => u.pathname !== "/account");
      await go("/account");
      // The page asks the server who she is, then goes to the sign-in: that may come after the network has gone quiet once.
      await page.waitForURL((u) => u.pathname === "/auth", { timeout: 15_000 }).catch(() => undefined);
      check(new URL(page.url()).pathname === "/auth", `After signing out /account opens ${new URL(page.url()).pathname}`);
    } },
  ];
}

async function main() {
  let c: Config;
  try { c = readConfig(process.env); } catch (e) {
    console.error((e as Error).message);
    process.exit(2);
  }
  const startedAt = new Date();
  mkdirSync(c.outDir, { recursive: true });
  const r = new Runner(secretsOf(c));
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch({ executablePath: c.chromium });
  let ok = false;
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: "America/New_York" });
    context.setDefaultTimeout(15_000);
    if (c.pin) await context.addCookies([{ name: c.pin.name, value: c.pin.value, url: c.base.origin, secure: c.base.protocol === "https:", httpOnly: true, sameSite: "Lax" }]);
    if (c.origin) await sendOrigin(context, c.base, c.origin);
    const page = await context.newPage();
    const shot = async (step: string, i: number) => {
      const file = `${String(i + 1).padStart(2, "0")}-${slug(step)}.png`;
      await page.screenshot({ path: join(c.outDir, file), fullPage: false });
      return file;
    };
    const steps = [...publicSteps(page, c.base, c.origin), ...(c.member ? memberSteps(page, c.base, c.member, r, c.origin) : [])];
    ok = await r.run(steps, shot);
  } finally {
    await browser.close();
    writeFileSync(join(c.outDir, "results.json"), JSON.stringify(results(c, r, startedAt, ok), null, 2) + "\n");
  }
  const undoOk = r.undone.every((u) => u.ok);
  console.log(ok && undoOk ? `All ${r.steps.length} steps passed. Results in ${c.outDir}.` : `Stopped. Results in ${c.outDir}/results.json.`);
  process.exit(ok && undoOk ? 0 : 1);
}

/** A local build answers only its APP_URL's Origin; this sends it on the app's own requests (local tries only). */
export async function sendOrigin(context: BrowserContext, base: URL, origin: string) {
  await context.route((u) => u.origin === base.origin, async (route) => {
    const req = route.request();
    if (req.isNavigationRequest() || (req.method() === "GET" && !/_serverFn|\/api\//.test(req.url()))) return route.continue();
    await route.fulfill({ response: await route.fetch({ headers: { ...req.headers(), origin } }) });
  });
}

/** Whether this file is the one node was asked to run (not imported by the tests), from any path, spaces and links included. */
const isMain = () => {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) await main();
