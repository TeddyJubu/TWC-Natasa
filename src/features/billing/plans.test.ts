import { describe, expect, it } from "vitest";
import { PRICE } from "@/features/membership/plans";
import { openDb } from "@/server/db";
import { FOUNDING_TRIAL_END, PAID_FROM, PLAN_KEYS, PLANS, mayHave, planFor, tierOf } from "./plans";

const none = { cohort: null, nonprofitVerified: false };
const newYork = (ms: number) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "short", hourCycle: "h23" }).format(ms);

describe("the billing plans", () => {
  it("are Member and Business, yearly, every amount from the public prices, in cents", () => {
    expect([...PLAN_KEYS]).toEqual(["member_yearly", "business_yearly"]);
    expect(PLANS.member_yearly).toEqual({ tier: "member", period: "year", cents: PRICE.member.year * 100 });
    expect(PLANS.business_yearly).toEqual({ tier: "business", period: "year", cents: PRICE.business.year * 100 });
    expect([PLANS.member_yearly.cents, PLANS.business_yearly.cents]).toEqual([8500, 14500]);
  });

  it("give no plan a minimum term", () => {
    expect(PLAN_KEYS.filter((k) => PLANS[k].minimumMonths)).toEqual([]);
  });

  it("charge nothing before midnight in New York on 23 December 2026, and end the founding trial on 1 January 2028", () => {
    expect(newYork(PAID_FROM)).toBe("12/23/26, 00:00");
    expect(newYork(FOUNDING_TRIAL_END)).toBe("1/1/28, 00:00");
  });

  it("map each lookup key to its tier, and nothing else to any", () => {
    expect(tierOf("member_yearly")).toBe("member");
    expect(tierOf("business_yearly")).toBe("business");
    for (const other of ["guest", "member", "member_monthly", "founder_business_yearly", "nonprofit_yearly", "", null, undefined, "price_123"]) expect(tierOf(other)).toBeNull();
  });
});

describe("planFor: the server's one choice of price", () => {
  it("gives the yearly plans, and none for a guest or a month", () => {
    expect(planFor("member", "year", none)).toBe("member_yearly");
    expect(planFor("business", "year", none)).toBe("business_yearly");
    expect(planFor("guest", "year", none)).toBeNull();
    for (const tier of ["member", "business", "nonprofit", "guest"] as const) expect(planFor(tier, "month", none)).toBeNull();
  });

  it("gives every cohort the list price: no founder Business", () => {
    for (const cohort of ["nb50", "wq12", "registered_2026"] as const) {
      expect(planFor("business", "year", { cohort, nonprofitVerified: false })).toBe("business_yearly");
      expect(planFor("member", "year", { cohort, nonprofitVerified: false })).toBe("member_yearly");
    }
  });

  it("gives a stored Nonprofit tier Business yearly, verified or not", () => {
    expect(planFor("nonprofit", "year", none)).toBe("business_yearly");
    expect(planFor("nonprofit", "year", { cohort: null, nonprofitVerified: true })).toBe("business_yearly");
  });

  it("lets the server accept each plan for any standing", () => {
    for (const key of PLAN_KEYS) {
      expect(mayHave(key, none)).toBe(true);
      expect(mayHave(key, { cohort: "nb50", nonprofitVerified: true })).toBe(true);
    }
  });
});

describe("the billing migration", () => {
  // The column's check still lists the plans retired on 2026-12-15 (an applied migration is never edited); every plan the
  // code can choose must be among them.
  it("allows every one of PLAN_KEYS as a plan", () => {
    const db = openDb(":memory:");
    for (const table of ["billing_setups", "subscriptions"]) {
      const { sql } = db.prepare("select sql from sqlite_master where name = ?").get(table) as { sql: string };
      const listed = sql.match(/plan in \(([^)]*)\)/)![1].split(",").map((s) => s.trim().replace(/'/g, ""));
      expect(listed).toEqual(expect.arrayContaining([...PLAN_KEYS]));
    }
  });
});
