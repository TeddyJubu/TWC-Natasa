// What members write takes its direction from its own first letters (Hebrew, Arabic): one rule in twc.css, whose every
// class must still be one the pages draw, or a rename would silently take the rule off those words.
import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";

it("members' words read in their own direction, on classes the pages still use", () => {
  const css = readFileSync("src/app/twc.css", "utf8");
  const [, selectors] = /\n(textarea, [^{}]*)\{ unicode-bidi: plaintext; \}/.exec(css)!;
  const classes = [...new Set([...selectors!.matchAll(/\.([\w-]+)/g)].map((m) => m[1]!))];
  expect(classes).toEqual(expect.arrayContaining(["whitespace-pre-line", "whitespace-pre-wrap", "air-entry-b", "air-reply-b", "air-msg-b", "book-bio", "twc-measure", "twc-words"]));
  const pages = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx") && !f.includes(".test.")).map((f) => readFileSync(`src/${f}`, "utf8")).join("\n");
  expect(classes.filter((c) => !new RegExp(`(?<![\\w-])${c}(?![\\w-])`).test(pages))).toEqual([]);
});
