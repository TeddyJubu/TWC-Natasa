import { describe, expect, it } from "vitest";
import { decisionText, resendText, type Decision } from "./decision";

const approved = (welcome: Extract<Decision, { did: "approved" }>["welcome"], applicationId: string | null = "a1"): Decision => ({ did: "approved", applicationId, welcome });
const declined = (email: Extract<Decision, { did: "declined" }>["email"]): Decision => ({ did: "declined", email });

describe("the words for a decision's outcome", () => {
  it("are calm when the email is queued (its delivery shows on the row, task M-7b), or when nothing was owed", () => {
    for (const decision of [approved({ queued: true }), approved({ queued: false, reason: "already-approved" }), declined("queued"), declined("not-asked"), declined("already-declined"), { did: "pending" } as const, { did: "closed" } as const, { did: "reopened" } as const]) {
      expect(decisionText("Rosa Diaz", decision), JSON.stringify(decision)).toMatchObject({ ok: true });
    }
    expect(decisionText("Rosa Diaz", approved({ queued: true })).text).toBe("Approved Rosa Diaz. The welcome email is on its way; whether it went shows on the row.");
    expect(decisionText("Rosa Diaz", declined("queued")).text).toBe("Declined Rosa Diaz. The email is on its way; whether it went shows on the row.");
  });

  it("are an alert whenever no email could be written, and say so", () => {
    for (const decision of [approved({ queued: false, reason: "no-application" }, null), declined("no-address")]) {
      const said = decisionText("Rosa Diaz", decision);
      expect(said.ok, said.text).toBe(false);
      expect(said.text).toMatch(/hasn’t been told\.$/);
      expect(said.text).toContain("Rosa Diaz");
    }
  });

  it("say the welcome is paused, calmly: nothing went wrong, and nobody was told", () => {
    expect(decisionText("Rosa Diaz", approved({ queued: false, reason: "paused" })))
      .toEqual({ ok: true, text: "Approved Rosa Diaz. The welcome email is paused, so none was sent and this person hasn’t been told." });
  });

  it("never claim an approval for an application that isn't approved", () => {
    expect(decisionText("Rosa", approved({ queued: false, reason: "not-approved" }))).toMatchObject({ ok: false, text: "The welcome email to Rosa was not sent: the application isn’t approved." });
  });

  it("after sending again", () => {
    expect(resendText("Rosa", { queued: true })).toBe("The welcome email to Rosa is on its way again.");
    expect(resendText("Rosa", { queued: false, reason: "not-approved" }))
      .toBe("The welcome email to Rosa wasn’t queued: the application isn’t approved, so this person hasn’t been told.");
    // A lost answer may have queued it: never say she hasn't been told when the row may say waiting.
    expect(resendText("Rosa", { queued: false, reason: "unconfirmed" }))
      .toBe("We couldn’t confirm the welcome email to Rosa was queued. Its line above shows whether it is waiting; if it still says failed, try again.");
  });
});
