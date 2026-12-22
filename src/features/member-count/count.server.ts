// The number of North Brooklyn members shown on the home page's band: the club's member list in Notion, the owner's
// source of truth (Teddy's decision on the website-issues list, 2026-12-20). Only a count ever leaves this module:
// no name, address or other field is read into the answer. It needs NOTION_API_KEY (a Notion integration shared with
// the list) and NOTION_MEMBERS_SOURCE (the list's data source id), both server-only. Unset, refused, slow or down, the
// answer is null and the page simply shows no number. Kept 15 minutes, so a visit never waits on Notion twice.
const API = "https://api.notion.com/v1";
const VERSION = "2025-09-03";
const TIMEOUT_MS = 10_000;
const KEEP_MS = 15 * 60_000;
const MAX_PAGES = 20; // 2,000 members: a runaway loop ends here

type Env = Record<string, string | undefined>;
let kept: { at: number; n: number | null } | undefined;
export const clearMemberCount = () => { kept = undefined; };

async function count(env: Env, fetcher: typeof fetch): Promise<number | null> {
  const key = env.NOTION_API_KEY?.trim(), source = env.NOTION_MEMBERS_SOURCE?.trim();
  if (!key || !source || !/^[0-9a-f-]{32,36}$/i.test(source)) return null;
  let n = 0, cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    // `filter_properties` goes in the address: Notion answers 400 to a body that carries it.
    const res = await fetcher(`${API}/data_sources/${source}/query?filter_properties=title`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Notion-Version": VERSION, "Content-Type": "application/json" },
      body: JSON.stringify({ filter: { property: "Person type", select: { equals: "Member" } }, page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) { console.error(`[member-count] notion answered ${res.status}`); return null; }
    const body = (await res.json()) as { results?: unknown[]; has_more?: boolean; next_cursor?: string | null };
    n += body.results?.length ?? 0;
    if (!body.has_more || !body.next_cursor) return n;
    cursor = body.next_cursor;
  }
  return null;
}

/** The count of members in the list, or null when it can't be had. */
export async function memberCount(env: Env = process.env, fetcher: typeof fetch = fetch, now = Date.now()): Promise<number | null> {
  if (kept && now - kept.at < KEEP_MS) return kept.n;
  let n: number | null = null;
  try { n = await count(env, fetcher); } catch { console.error("[member-count] notion could not be reached"); }
  kept = { at: now, n: n ?? kept?.n ?? null }; // a failed read keeps the last good number
  return kept.n;
}
