import { describe, expect, it } from "vitest";
import { dayHeading, lastLine, pieces, rowsOf, seenUnder, type Outgoing } from "./messages-format";
import type { Message } from "./wire";

const NOW = new Date("2026-12-20T20:00:00Z"); // a Sunday afternoon in New York
const msg = (id: number, from: string, at: string, body = `m${id}`): Message => ({ id, conversationId: "c", from, body, createdAt: at });

describe("dayHeading", () => {
  it("says Today, Yesterday, the weekday, then the date", () => {
    expect(dayHeading("2026-12-20T15:00:00Z", NOW)).toBe("Today");
    expect(dayHeading("2026-12-19T15:00:00Z", NOW)).toBe("Yesterday");
    expect(dayHeading("2026-12-16T15:00:00Z", NOW)).toBe("Wednesday");
    expect(dayHeading("2026-11-03T15:00:00Z", NOW)).toBe("Nov 3");
    expect(dayHeading("2025-11-03T15:00:00Z", NOW)).toBe("Nov 3, 2025");
  });
  it("counts New York days, not the reader's", () => {
    expect(dayHeading("2026-12-21T03:30:00Z", NOW)).toBe("Today"); // 10:30 pm on the 20th in New York
  });
});

describe("rowsOf", () => {
  const out = (clientId: string, at: string): Outgoing => ({ clientId, body: clientId, createdAt: at, state: "sending", retry: true });
  it("groups one writer's messages into a run, and starts another after a gap or a change of writer", () => {
    const rows = rowsOf([
      msg(1, "ines", "2026-12-20T15:00:00Z"), msg(2, "ines", "2026-12-20T15:02:00Z"), msg(3, "me", "2026-12-20T15:03:00Z"),
      msg(4, "me", "2026-12-20T15:10:00Z"),
    ], [], "me", NOW);
    expect(rows.map((r) => r.kind === "day" ? `day:${r.label}` : `run:${r.mine ? "me" : r.from}:${r.items.length}`)).toEqual(["day:Today", "run:ines:2", "run:me:1", "run:me:1"]);
  });
  it("puts a day heading where the day changes", () => {
    const rows = rowsOf([msg(1, "ines", "2026-12-19T15:00:00Z"), msg(2, "ines", "2026-12-20T15:00:00Z")], [], "me", NOW);
    expect(rows.filter((r) => r.kind === "day").map((r) => r.kind === "day" && r.label)).toEqual(["Yesterday", "Today"]);
  });
  it("shows mine that are still on their way after the confirmed ones, in the same run when they follow mine", () => {
    const rows = rowsOf([msg(1, "me", "2026-12-20T15:00:00Z")], [out("a", "2026-12-20T15:01:00Z"), out("b", "2026-12-20T15:01:10Z")], "me", NOW);
    const run = rows.find((r) => r.kind === "run");
    expect(run?.kind === "run" && run.items.map((i) => i.key)).toEqual(["m1", "oa", "ob"]);
  });
});

describe("seenUnder", () => {
  it("is my newest message she has read, never a deleted one", () => {
    const list = [msg(1, "me", "2026-12-20T15:00:00Z"), msg(2, "ines", "2026-12-20T15:01:00Z"), { ...msg(3, "me", "2026-12-20T15:02:00Z"), deleted: true as const }, msg(4, "me", "2026-12-20T15:03:00Z")];
    expect(seenUnder(list, "me", 3)).toBe(1);
    expect(seenUnder(list, "me", 4)).toBe(4);
    expect(seenUnder(list, "me", 0)).toBeNull();
  });
});

describe("pieces", () => {
  it("makes https addresses links and leaves everything else as text", () => {
    expect(pieces("see https://example.org/a?b=1 now")).toEqual([{ text: "see " }, { text: "https://example.org/a?b=1", href: "https://example.org/a?b=1" }, { text: " now" }]);
  });
  it("keeps a full stop or a bracket that closes the sentence out of the link", () => {
    expect(pieces("Read https://example.org/a.")).toEqual([{ text: "Read " }, { text: "https://example.org/a", href: "https://example.org/a" }, { text: "." }]);
    expect(pieces("(https://example.org/a)")).toEqual([{ text: "(" }, { text: "https://example.org/a", href: "https://example.org/a" }, { text: ")" }]);
    expect(pieces("https://en.wikipedia.org/wiki/A_(b)")).toEqual([{ text: "https://en.wikipedia.org/wiki/A_(b)", href: "https://en.wikipedia.org/wiki/A_(b)" }]);
  });
  it("never links javascript:, data:, http: or a bare www address", () => {
    for (const bad of ["javascript:alert(1)", "data:text/html,<script>1</script>", "http://example.org", "www.example.org", "JAVASCRIPT:alert(1)", "https:javascript:alert(1)"]) {
      expect(pieces(`x ${bad} y`).some((p) => p.href), bad).toBe(false);
    }
  });
  it("hands back words with no link as one piece, and nothing for no words", () => {
    expect(pieces("hello")).toEqual([{ text: "hello" }]);
    expect(pieces("")).toEqual([]);
  });
});

describe("lastLine", () => {
  it("is her words, mine after You, or that it was deleted", () => {
    expect(lastLine(msg(1, "ines", "2026-12-20T15:00:00Z", "Hello\n there"), "me")).toBe("Hello there");
    expect(lastLine(msg(1, "me", "2026-12-20T15:00:00Z", "Hi"), "me")).toBe("You: Hi");
    expect(lastLine({ ...msg(1, "me", "2026-12-20T15:00:00Z"), body: "", deleted: true }, "me")).toBe("Message deleted");
    expect(lastLine(null, "me")).toBe("");
  });
});
