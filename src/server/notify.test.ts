// firstName / confirmFooter: greeting-safe names and the fixed confirmation footer.
import { afterEach, describe, expect, it, vi } from "vitest";
import { adminAddresses, confirmFooter, firstName, notifyAdmins, oneLine } from "./notify";

describe("firstName", () => {
  it("takes the first word of a plain name", () => {
    expect(firstName("Rosa Diaz")).toBe("Rosa");
    expect(firstName("  Ana-Maria  Ruiz ")).toBe("Ana-Maria");
    expect(firstName("O'Brien")).toBe("O'Brien");
  });

  it("falls back to 'there' for empty, URL-ish or address-ish words", () => {
    expect(firstName("")).toBe("there");
    expect(firstName("   ")).toBe("there");
    expect(firstName("https://evil.test")).toBe("there");
    expect(firstName("www.evil.test")).toBe("there");
    expect(firstName("a@b.test")).toBe("there");
    expect(firstName("Hi<script>")).toBe("there");
    expect(firstName("x".repeat(61))).toBe("there");
  });
});

describe("oneLine / confirmFooter", () => {
  it("strips line breaks from a subject fragment", () => {
    expect(oneLine("Bea\r\nBcc: x@evil.test")).toBe("Bea Bcc: x@evil.test");
  });

  it("names the form and says a stranger can ignore it", () => {
    expect(confirmFooter("contact form")).toContain("contact form");
    expect(confirmFooter("contact form")).toContain("If that wasn't you");
    expect(confirmFooter("contact form")).toContain("The Women's Collective");
  });
});

describe("adminAddresses", () => {
  const db = { prepare: () => ({ all: () => [{ email: "admin-a@x.test" }, { email: "admin-b@x.test" }] }) } as unknown as Parameters<typeof adminAddresses>[0];
  afterEach(() => { vi.unstubAllEnvs(); });

  it("is every admin account while ADMIN_ALERT_TO is unset", () => {
    vi.stubEnv("ADMIN_ALERT_TO", "");
    expect(adminAddresses(db)).toEqual(["admin-a@x.test", "admin-b@x.test"]);
  });

  it("is only the club inbox(es) in ADMIN_ALERT_TO when it is set", () => {
    vi.stubEnv("ADMIN_ALERT_TO", " club@x.test , second@x.test ,");
    expect(adminAddresses(db)).toEqual(["club@x.test", "second@x.test"]);
  });
});

describe("notifyAdmins", () => {
  const db = { prepare: () => ({ all: () => [{ email: "admin-a@x.test" }, { email: "admin-b@x.test" }, { email: "admin-c@x.test" }] }) } as unknown as Parameters<typeof notifyAdmins>[0];
  const alert = { subject: "New application: Rosa Diaz", text: "From rosa@x.test" };
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const failing = (sends: (to: string) => boolean) => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CF_EMAIL_ACCOUNT_ID", "acct-123");
    vi.stubEnv("CF_EMAIL_API_TOKEN", "cf-secret-token");
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const [to] = (JSON.parse(init.body as string) as { to: string[] }).to;
      return new Response(JSON.stringify({ success: sends(to), errors: [{ code: 10001, message: `${to} refused` }] }), { status: sends(to) ? 200 : 403 });
    }));
    const lines: string[] = [];
    for (const level of ["warn", "error", "info", "log"] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { lines.push(args.join(" ")); });
    return lines;
  };

  it("logs a lost alert by its place in the list and its reason code, never the address", async () => {
    const lines = failing((to) => to === "admin-b@x.test");
    expect(await notifyAdmins(db, alert)).toBe(true);
    const ours = lines.filter((line) => line.startsWith("[notify]"));
    expect(ours).toEqual([
      "[notify] admin alert not sent (send-failed): recipient 1 of 3",
      "[notify] admin alert not sent (send-failed): recipient 3 of 3",
    ]);
    for (const line of lines) expect(line).not.toMatch(/@|x\.test|admin-|Rosa|cf-secret-token/);
  });

  it("says so the same way when nothing is set up to send, for the club inbox too", async () => {
    const lines = failing(() => false);
    vi.stubEnv("CF_EMAIL_API_TOKEN", "");
    vi.stubEnv("ADMIN_ALERT_TO", "inbox@club.test");
    expect(await notifyAdmins(db, alert)).toBe(false);
    expect(lines).toEqual(["[notify] admin alert not sent (not-configured): recipient 1 of 1"]);
  });
});
