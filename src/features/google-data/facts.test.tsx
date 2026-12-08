// @vitest-environment jsdom
// /google-data states only what the code makes true (owner's decision, 2026-12-08): each fact it shows is tied here to
// the constant, column or script line behind it, so the page fails the suite when the code moves.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";
import { INDEXED } from "@/app/seo";
import { openDb } from "@/server/db";
import { GMAIL_SCOPE } from "@/server/gmail";
import { isPinOpen } from "@/server/pin-open";
import { BACKFILL, BACKFILL_MAX as SYNC_MAX, TICK_MS } from "@/features/mail/sync.server";
import { Route } from "@/routes/google-data";
import { BACKFILL_DAYS, BACKFILL_MAX, BACKUP_DAYS, GOOGLE_SCOPE, STORED_CONNECTION, STORED_MESSAGE, SYNC_EVERY, USER_DATA_POLICY } from "./facts";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

afterEach(cleanup);
const columns = (table: string) => (openDb(":memory:").prepare(`pragma table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
const show = () => {
  const Page = Route.options.component as React.ComponentType;
  renderWithQueries(<Page />, [[["viewer"], { signedIn: false, member: false, admin: false }]]);
  return screen.getByRole("main").textContent ?? "";
};

describe("/google-data's facts", () => {
  it("names the one scope Connect Gmail asks for", () => {
    expect(GOOGLE_SCOPE).toBe(GMAIL_SCOPE);
    expect(show()).toContain(GMAIL_SCOPE);
  });

  it("gives the backfill's days and count, and the sync's pace, as the sync has them", () => {
    expect(BACKFILL).toBe(`newer_than:${BACKFILL_DAYS}d`);
    expect(BACKFILL_MAX).toBe(SYNC_MAX);
    expect(TICK_MS).toBe(60_000);
    expect(SYNC_EVERY).toBe("about once a minute");
    const text = show();
    expect(text).toContain(`the last ${BACKFILL_DAYS} days (at most ${BACKFILL_MAX.toLocaleString("en-US")} messages)`);
    expect(text).toContain(SYNC_EVERY);
  });

  it("lists every column the site keeps, and no other (migration 0066)", () => {
    expect(Object.keys(STORED_MESSAGE)).toEqual(columns("gmail_messages"));
    expect(Object.keys(STORED_CONNECTION)).toEqual(columns("gmail_state"));
    const text = show();
    for (const words of [...Object.values(STORED_MESSAGE), ...Object.values(STORED_CONNECTION)]) expect(text).toContain(words);
  });

  it("gives the backups' days as the backup script deletes them", () => {
    expect(readFileSync("deploy/twc-natasa/twc-natasa-backup", "utf8")).toMatch(new RegExp(`-name 'nightly-\\*\\.db'[^\\n]*-mtime \\+${BACKUP_DAYS} -delete`));
    expect(show()).toContain(`kept on the server for ${BACKUP_DAYS} days`);
  });

  it("carries Google's Limited Use sentence as Google words it, and says it is not the privacy policy", () => {
    const text = show().replace(/\s+/g, " ");
    expect(text).toContain("The Women’s Collective’s use and transfer to any other app of information received from Google APIs will adhere to Google API Services User Data Policy, including the Limited Use requirements.");
    expect(screen.getByRole("link", { name: "Google API Services User Data Policy" }).getAttribute("href")).toBe(USER_DATA_POLICY);
    expect(text).toContain("it is not the site’s privacy policy");
  });
});

describe("/google-data", () => {
  it("is one main with one h1, open without the PIN, and kept out of search", () => {
    show();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expectNoSkippedHeadings();
    expect(isPinOpen("/google-data")).toBe(true);
    expect(INDEXED.has("/google-data")).toBe(false);
    const head = Route.options.head!({} as never) as { meta: { name?: string; content?: string }[] };
    expect(head.meta).toContainEqual({ name: "robots", content: "noindex" });
  });
});
