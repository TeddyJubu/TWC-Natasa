// @vitest-environment jsdom
// /google-data draws every fact in facts.ts (facts.test.ts ties each to the code), Google's Limited Use sentence as
// Google words it, the line saying it is not the privacy policy, and noindex.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";
import { Route } from "@/routes/google-data";
import { BACKFILL_DAYS, BACKFILL_MAX, BACKUP_DAYS, GOOGLE_SCOPE, STORED_CONNECTION, STORED_MESSAGE, SYNC_EVERY, USER_DATA_POLICY } from "./facts";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

afterEach(cleanup);
const show = () => {
  const Page = Route.options.component as React.ComponentType;
  renderWithQueries(<Page />, [[["viewer"], { signedIn: false, member: false, admin: false }]]);
  return (screen.getByRole("main").textContent ?? "").replace(/\s+/g, " ");
};

describe("/google-data", () => {
  it("states each fact facts.ts holds", () => {
    const text = show();
    expect(text).toContain(GOOGLE_SCOPE);
    expect(text).toContain(`the last ${BACKFILL_DAYS} days (at most ${BACKFILL_MAX.toLocaleString("en-US")} messages)`);
    expect(text).toContain(SYNC_EVERY);
    for (const words of [...Object.values(STORED_MESSAGE), ...Object.values(STORED_CONNECTION)]) expect(text).toContain(words);
    expect(text).toContain(`until the nightly cleanup finds them more than ${BACKUP_DAYS} full days old`);
  });

  it("carries Google's Limited Use sentence as Google words it, and says it is not the privacy policy", () => {
    const text = show();
    expect(text).toContain("The Women’s Collective’s use and transfer to any other app of information received from Google APIs will adhere to Google API Services User Data Policy, including the Limited Use requirements.");
    expect(screen.getByRole("link", { name: "Google API Services User Data Policy" }).getAttribute("href")).toBe(USER_DATA_POLICY);
    expect(text).toContain("it is not the site’s privacy policy");
  });

  it("is one main with one h1, and noindex", () => {
    show();
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expectNoSkippedHeadings();
    const head = Route.options.head!({} as never) as { meta: { name?: string; content?: string }[] };
    expect(head.meta).toContainEqual({ name: "robots", content: "noindex" });
  });
});
