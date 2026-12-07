import { describe, expect, it } from "vitest";
import { PRICE } from "@/features/membership/plans";
import { openDb } from "@/server/db";
import { FIRST_YEAR_COUPON_CENTS, FOUNDING_TRIAL_END, PAID_FROM, PLAN_KEYS, PLANS, mayHave, planFor, tierOf } from "./plans";

const none = { cohort: null, nonprofitVerified: false };
const newYork = (ms: number) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "short", hourCycle: "h23" }).format(ms);

describe("the billing plans", () => {
  it("take every amount from the public prices, in cents", () => {
    expect(PLANS.member_monthly.cents).toBe(PRICE.member.month * 100);
    expect(PLANS.member_yearly.cents).toBe(PRICE.member.year * 100);
    expect(PLANS.business_monthly.cents).toBe(PRICE.business.month * 100);
    expect(PLANS.business_yearly.cents).toBe(PRICE.business.year * 100);
    expect(PLANS.nonprofit_yearly.cents).toBe(PRICE.nonprofit.year * 100);
    expect(PLANS.founder_business_monthly.cents).toBe(PRICE.founderBusiness.month * 100);
    expect(PLANS.founder_business_yearly.cents).toBe(PRICE.founderBusiness.year * 100);
    expect(PLANS.member_yearly.cents - FIRST_YEAR_COUPON_CENTS).toBe(PRICE.firstYearMember2027 * 100);
  });

  it("give a minimum term to Member monthly only", () => {
    expect(PLAN_KEYS.filter((k) => PLANS[k].minimumMonths)).toEqual(["member_monthly"]);
    expect(PLANS.member_monthly.minimumMonths).toBe(3);
  });

  it("charge nothing before midnight in New York on 1 January 2027, and end the founding trial a year later", () => {
    expect(newYork(PAID_FROM)).toBe("1/1/27, 00:00");
    expect(newYork(FOUNDING_TRIAL_END)).toBe("1/1/28, 00:00");
  });

  it("map each lookup key to its tier, and nothing else to any", () => {
    expect(tierOf("business_yearly")).toBe("business");
    expect(tierOf("founder_business_monthly")).toBe("business");
    expect(tierOf("nonprofit_yearly")).toBe("nonprofit");
    for (const other of ["guest", "member", "", null, undefined, "price_123"]) expect(tierOf(other)).toBeNull();
  });
});

describe("planFor: the server's one choice of price", () => {
  it("gives the standard plans, and none for a guest", () => {
    expect(planFor("member", "month", none)).toBe("member_monthly");
    expect(planFor("business", "year", none)).toBe("business_yearly");
    expect(planFor("guest", "year", none)).toBeNull();
  });

  it("gives founder Business to the two founding cohorts only", () => {
    for (const cohort of ["nb50", "wq12"] as const) {
      expect(planFor("business", "month", { cohort, nonprofitVerified: false })).toBe("founder_business_monthly");
      expect(planFor("business", "year", { cohort, nonprofitVerified: false })).toBe("founder_business_yearly");
      expect(planFor("member", "year", { cohort, nonprofitVerified: false })).toBe("member_yearly");
    }
    expect(planFor("business", "year", { cohort: "registered_2026", nonprofitVerified: false })).toBe("business_yearly");
  });

  it("gives Nonprofit yearly only once her status is verified", () => {
    expect(planFor("nonprofit", "year", none)).toBeNull();
    expect(planFor("nonprofit", "month", { cohort: null, nonprofitVerified: true })).toBeNull();
    expect(planFor("nonprofit", "year", { cohort: null, nonprofitVerified: true })).toBe("nonprofit_yearly");
  });

  it("refuses a plan handed to the server that her standing doesn't allow", () => {
    expect(mayHave("founder_business_yearly", none)).toBe(false);
    expect(mayHave("business_yearly", { cohort: "nb50", nonprofitVerified: false })).toBe(false);
    expect(mayHave("nonprofit_yearly", none)).toBe(false);
    expect(mayHave("member_monthly", none)).toBe(true);
  });
});

describe("the billing migration", () => {
  it("allows exactly PLAN_KEYS as a plan", () => {
    const db = openDb(":memory:");
    for (const table of ["billing_setups", "subscriptions"]) {
      const { sql } = db.prepare("select sql from sqlite_master where name = ?").get(table) as { sql: string };
      const listed = sql.match(/plan in \(([^)]*)\)/)![1].split(",").map((s) => s.trim().replace(/'/g, ""));
      expect(listed).toEqual([...PLAN_KEYS]);
    }
  });
});
