import { describe, expect, it } from "vitest";
// Beside the server's rule it is held to: /account's own folder imports no server code, tests included (step5-rules.test.ts).
import { starOf } from "./lexicon.server";
import type { AnswerValue, OwnLexicon, PromptId, StarPoint } from "./prompts";
import type { Profile } from "@/features/members/queries";
import { POINT_ORDER, countLine, coverOf, firstOpenPoint, leftLine, nextPoint, pointNumber, progressOf } from "@/features/account/star-points";

const line = (text: string): AnswerValue => ({ kind: "line", text });
const profile = { full_name: "Rosa Diaz", neighborhood: "Astoria", role_title: "Baker", avatar_path: "u1/avatar-1.png" } as Profile;
/** What the page is given: her answers, and the star the server makes of them. */
const own = (answers: OwnLexicon["answers"], p = profile) => ({ answers, star: starOf({ row: p as never, answers }) });
const at = (point: StarPoint, answers: OwnLexicon["answers"], p = profile) => progressOf(point, own(answers, p), coverOf(p));

describe("the counts on her star follow the server's own rule (§6)", () => {
  const answers: [string, OwnLexicon["answers"]][] = [
    ["nothing", {}],
    ["two stories", { grew_up: { kind: "place", place: "Queens" }, first_job: line("Bakery") }],
    ["three stories", { grew_up: { kind: "place", place: "Queens" }, first_job: line("Bakery"), school: { kind: "name", name: "ICE" } }],
    ["her business without a second answer", { what_i_do: line("I bake") }],
    ["a project without her business", { project: line("A cookbook") }],
    ["her business and a promotion", { what_i_do: line("I bake"), promotion: { kind: "promotion", text: "10% off" } }],
    ["what she is looking for", { looking_for: line("Shops") }],
    ["only the question she asks", { community_question: line("Who fixes ovens?") }],
    ["four favorites", { spot: { kind: "name", name: "The park" }, book: { kind: "title", title: "Emma" }, song: { kind: "title", title: "Hey" }, motto: line("Go") }],
  ];
  it.each(answers)("%s: a point is complete exactly when it is lit", (_what, given) => {
    for (const point of POINT_ORDER) {
      const p = at(point, given);
      expect([point, p.done === p.of]).toEqual([point, p.lit]);
      expect(p.needs.filter((n) => n.done)).toHaveLength(p.done);
    }
  });
  it.each([["no portrait", { avatar_path: null }], ["no neighborhood", { neighborhood: null }], ["no profession", { role_title: " " }]])("the cover with %s is one short, and not lit", (_what, over) => {
    const p = at("cover", {}, { ...profile, ...over } as Profile);
    expect([p.done, p.of, p.lit]).toEqual([3, 4, false]);
  });
});

describe("what a point asks next", () => {
  it("her business asks what lights it first, then the rest of the page", () => {
    expect(at("business", {}).open.slice(0, 2)).toEqual(["what_i_do", "project"]);
    expect(at("business", { what_i_do: line("I bake") }).open[0]).toBe("project");
    expect(at("business", { project: line("A cookbook") }).open[0]).toBe("what_i_do");
    const lit = at("business", { what_i_do: line("I bake"), promotion: { kind: "promotion", text: "10% off" } });
    expect(lit.open).not.toContain("promotion");
    expect(lit.open).toContain("project");
  });
  it("a story lists three things, hers first", () => {
    const p = at("story", { first_job: line("Bakery") });
    expect(p.needs.map((n) => [n.prompt, n.done])).toEqual([["first_job", true], ["live_now", false], ["grew_up", false]] satisfies [PromptId, boolean][]);
  });
  it("opens at the first point not lit, the cover once all are, and goes around", () => {
    expect(firstOpenPoint(own({}).star)).toBe("story");
    expect(firstOpenPoint(own({}, { ...profile, avatar_path: null } as Profile).star)).toBe("cover");
    expect(firstOpenPoint({ ...own({}).star, points: { cover: true, story: true, business: true, looking: true, favorites: true } })).toBe("cover");
    expect(POINT_ORDER.map(nextPoint)).toEqual(["story", "business", "looking", "favorites", "cover"]);
  });
});

it("says how far she is in words", () => {
  expect(pointNumber("looking")).toBe("Point 04");
  expect(countLine("cover", { done: 3, of: 4 })).toBe("3 of 4 done");
  expect(countLine("story", { done: 0, of: 3 })).toBe("0 of 3 answers");
  expect(countLine("looking", { done: 1, of: 1 })).toBe("1 of 1 answer");
  expect(leftLine(at("story", {}))).toBe("Three answers and this point lights up.");
  expect(leftLine(at("looking", {}))).toBe("One answer left and this point lights up.");
  expect(leftLine(at("looking", { looking_for: line("Shops") }))).toBe("This point is lit. Add more whenever you like.");
});
