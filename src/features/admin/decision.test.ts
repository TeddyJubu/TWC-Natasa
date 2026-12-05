import { describe, expect, it } from "vitest";
import { decisionText, resendText, type Decision } from "./decision";

const approved = (welcome: Extract<Decision, { did: "approved" }>["welcome"], applicationId: string | null = "a1"): Decision => ({ did: "approved", applicationId, welcome });
const declined = (email: Extract<Decision, { did: "declined" }>["email"]): Decision => ({ did: "declined", email });

describe("the words for a decision's outcome", () => {
  it("say she was told only when the email went, or when nothing was owed", () => {
    for (const decision of [approved({ sent: true }), approved({ sent: false, reason: "already-approved" }), declined("sent"), declined("not-asked"), declined("already-declined"), { did: "pending" } as const, { did: "closed" } as const, { did: "reopened" } as const]) {
      expect(decisionText("Rosa Diaz", decision), JSON.stringify(decision)).toMatchObject({ ok: true, resend: null });
    }
  });

  it("are an alert whenever the person still hasn't been told, and say so", () => {
    const untold: Decision[] = [
      approved({ sent: false, reason: "send-failed" }), approved({ sent: false, reason: "not-configured" }), approved({ sent: false, reason: "no-application" }, null),
      declined("send-failed"), declined("not-configured"), declined("no-address"),
    ];
    for (const decision of untold) {
      const said = decisionText("Rosa Diaz", decision);
      expect(said.ok, said.text).toBe(false);
      expect(said.text).toMatch(/hasn’t been told\.$/);
      expect(said.text).toContain("Rosa Diaz");
    }
  });

  it("offer the welcome again only where sending again could work: an approval whose send failed or isn't set up", () => {
    expect(decisionText("Rosa", approved({ sent: false, reason: "send-failed" })).resend).toBe("a1");
    expect(decisionText("Rosa", approved({ sent: false, reason: "not-configured" })).resend).toBe("a1");
    expect(decisionText("Rosa", approved({ sent: false, reason: "no-application" }, null)).resend).toBeNull();
    expect(decisionText("Rosa", approved({ sent: false, reason: "not-approved" })).resend).toBeNull();
    expect(decisionText("Rosa", declined("send-failed")).resend).toBeNull();
  });

  it("never claim an approval for an application that isn't approved", () => {
    expect(decisionText("Rosa", approved({ sent: false, reason: "not-approved" }))).toMatchObject({ ok: false, text: "The welcome email to Rosa was not sent: the application isn’t approved." });
  });

  it("after sending again", () => {
    expect(resendText("Rosa", true)).toBe("The welcome email to Rosa was sent.");
    expect(resendText("Rosa", false)).toBe("The welcome email to Rosa still didn’t send, so this person hasn’t been told.");
  });
});
