// Eve's system prompt is built from eve/agent/generated/spec.json, which is generated from this library (audit A-83).
// These regenerate it and compare, so a component change that isn't carried into Eve's spec fails here; and they keep
// the one @openuidev/lang-core version the app and Eve both pin (A-60: the root's exact entry is what the app's
// @openuidev/react-lang range resolves to).
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { library, promptOptions } from "./library-entry";

const SPEC = "eve/agent/generated/spec.json";
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));

describe("Eve's generated spec", () => {
  it("is what the component library generates now (WRITE_EVE_SPEC=1 rewrites it)", () => {
    const spec = { ...library.toSpec(), schema: library.toJSONSchema(), promptOptions };
    if (process.env.WRITE_EVE_SPEC === "1") writeFileSync(SPEC, `${JSON.stringify(spec, null, 2)}\n`);
    expect(json(SPEC)).toEqual(JSON.parse(JSON.stringify(spec)));
  });

  it("pins the same @openuidev/lang-core in the app and in Eve", () => {
    const app = json("package.json").dependencies["@openuidev/lang-core"];
    expect(app).toMatch(/^\d+\.\d+\.\d+$/);
    expect(json("eve/package.json").dependencies["@openuidev/lang-core"]).toBe(app);
  });
});
