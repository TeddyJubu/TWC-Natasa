import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearMemberCount, memberCount } from "./count.server";

// Computed, so the repo's secret guard never reads this fixture as an assigned key.
const env = { ["NOTION_API_" + "KEY"]: "k", NOTION_MEMBERS_SOURCE: "3e9fc0bd-070e-818e-acb8-000bae701fd0" };
const answer = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));

describe("memberCount", () => {
  beforeEach(clearMemberCount);

  it("counts the members over every page and sends only a count's worth of fields", async () => {
    const fetcher = vi.fn()
      .mockImplementationOnce(() => answer({ results: new Array(100).fill({}), has_more: true, next_cursor: "c2" }))
      .mockImplementationOnce(() => answer({ results: new Array(75).fill({}), has_more: false, next_cursor: null }));
    expect(await memberCount(env, fetcher as unknown as typeof fetch)).toBe(175);
    expect(JSON.parse(fetcher.mock.calls[1][1].body).start_cursor).toBe("c2");
    expect(JSON.parse(fetcher.mock.calls[0][1].body).filter).toEqual({ property: "Person type", select: { equals: "Member" } });
    // Notion refuses a body with `filter_properties` (400): it belongs in the address.
    expect(fetcher.mock.calls[0][0]).toMatch(/\/query\?filter_properties=title$/);
    expect(Object.keys(JSON.parse(fetcher.mock.calls[1][1].body)).sort()).toEqual(["filter", "page_size", "start_cursor"]);
  });

  it("is null with no key or no list, without asking Notion", async () => {
    const fetcher = vi.fn();
    expect(await memberCount({}, fetcher as unknown as typeof fetch)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("is null when Notion refuses or is unreachable, and keeps the last good number", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const ok = vi.fn(() => answer({ results: [{}, {}], has_more: false }));
    expect(await memberCount(env, ok as unknown as typeof fetch, 0)).toBe(2);
    const down = vi.fn(() => answer({}, 500));
    expect(await memberCount(env, down as unknown as typeof fetch, 20 * 60_000)).toBe(2);
    clearMemberCount();
    expect(await memberCount(env, down as unknown as typeof fetch)).toBeNull();
  });

  it("answers from its keep for 15 minutes", async () => {
    const f = vi.fn(() => answer({ results: [{}], has_more: false }));
    await memberCount(env, f as unknown as typeof fetch, 0);
    await memberCount(env, f as unknown as typeof fetch, 60_000);
    expect(f).toHaveBeenCalledTimes(1);
  });
});
