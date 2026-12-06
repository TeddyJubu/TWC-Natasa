import { describe, expect, it } from "vitest";
import { contractTarget } from "../../cal-contract/target";

// The Cal contract suite writes to the Cal it is pointed at, and Cal emails its host for every RSVP, so it must never
// reach the club's own Cal (audit O-17).
describe("the Cal contract suite's target", () => {
  const sandbox = { CAL_CONTRACT_API_URL: "http://127.0.0.1:3191/", CAL_CONTRACT_WEB_URL: "http://127.0.0.1:3190", CAL_CONTRACT_API_KEY: "cal_test_x" };

  it("is the sandbox its settings name", () => {
    expect(contractTarget(sandbox)).toEqual({ apiUrl: "http://127.0.0.1:3191", webUrl: "http://127.0.0.1:3190", apiKey: "cal_test_x" });
  });

  it("is nothing until all three settings are given", () => {
    for (const key of Object.keys(sandbox)) expect(contractTarget({ ...sandbox, [key]: "" })).toHaveProperty("skip");
  });

  it.each([
    ["the public host", "CAL_CONTRACT_API_URL", "https://cal.thewomenscollective.club/api/v2"],
    ["any club host", "CAL_CONTRACT_WEB_URL", "https://new.thewomenscollective.club"],
    ["the live API on the gateway", "CAL_CONTRACT_API_URL", "http://172.18.0.1:3181"],
    ["the live web on the gateway", "CAL_CONTRACT_WEB_URL", "http://172.18.0.1:3180"],
  ])("refuses %s", (_, key, value) => {
    expect(contractTarget({ ...sandbox, [key]: value })).toMatchObject({ skip: expect.stringMatching(/live Cal/) });
  });
});
