import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SEND_TIMEOUT_MS, sendEmail } from "./email";
import { EMAIL_LOGO_PNG_BASE64 } from "./email-logo";
import { CONSTELLATION_LOGO_PNG_BASE64 } from "./email-logo-constellations";

const fetchMock = vi.fn();
const mail = { to: "rosa@x.test", subject: "Hello", text: "Open https://example.test/link" };

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("CF_EMAIL_ACCOUNT_ID", "acct-123");
  vi.stubEnv("CF_EMAIL_API_TOKEN", "cf-secret-token");
  vi.stubEnv("EMAIL_FROM", "");
  vi.stubEnv("NODE_ENV", "production");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fetchMock.mockReset();
});

describe("sendEmail", () => {
  it("posts one email to the Cloudflare Email Sending API: its text as written, the same words in the layout, the logo inline", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true, result: {} })));
    expect(await sendEmail(mail)).toEqual({ sent: true });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.cloudflare.com/client/v4/accounts/acct-123/email/sending/send");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ Authorization: "Bearer cf-secret-token", "Content-Type": "application/json" });
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["attachments", "from", "html", "subject", "text", "to"]);
    expect(body).toMatchObject({ from: { address: "info@thewomenscollective.club", name: "The Women's Collective" }, to: ["rosa@x.test"], subject: "Hello", text: mail.text });
    expect(body.html).toContain('<a href="https://example.test/link"');
    expect(body.html).toContain('src="cid:twc-logo"');
    expect(body.attachments).toEqual([{ content: expect.stringMatching(/^iVBORw0KGgo/), content_id: "twc-logo", disposition: "inline", filename: "the-womens-collective.png", type: "image/png" }]);
  });

  it("carries a reply's threading headers, and none when it has none (admin Mail, design TWCN-17 §1)", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true })));
    await sendEmail({ ...mail, headers: { "In-Reply-To": "<a@x.test>", References: "<p@x.test> <a@x.test>" } });
    await sendEmail({ ...mail, headers: {} });
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string) as Record<string, unknown>);
    expect(bodies[0]!.headers).toEqual({ "In-Reply-To": "<a@x.test>", References: "<p@x.test> <a@x.test>" });
    expect("headers" in bodies[1]!).toBe(false);
  });

  it("sends to more than one address, with a Cc and attachments, only when given (admin Mail's compose and forward)", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true })));
    await sendEmail({ ...mail, moreTo: ["mo@y.test"], cc: ["kit@z.test"], attachments: [{ filename: "plan.pdf", type: "application/pdf", content: "JVBERi0x" }] });
    await sendEmail(mail);
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string) as Record<string, unknown>);
    expect(bodies[0]).toMatchObject({ to: ["rosa@x.test", "mo@y.test"], cc: ["kit@z.test"] });
    // The layout's inline logo first, then the forward's files as attachments.
    expect((bodies[0]!.attachments as { disposition: string }[]).map((a) => a.disposition)).toEqual(["inline", "attachment"]);
    expect((bodies[0]!.attachments as unknown[])[1]).toEqual({ filename: "plan.pdf", type: "application/pdf", content: "JVBERi0x", disposition: "attachment" });
    expect(bodies[1]!.to).toEqual(["rosa@x.test"]);
    expect("cc" in bodies[1]!).toBe(false);
    expect((bodies[1]!.attachments as { disposition: string }[]).map((a) => a.disposition)).toEqual(["inline"]);
  });

  it("names the addresses Cloudflare took but never delivered to (a permanent bounce, or suppressed), lower case", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ success: true, result: { delivered: ["rosa@x.test"], permanent_bounces: ["Mo@y.test"], queued: [], suppressed_recipients: ["kit@z.test"] } })));
    expect(await sendEmail({ ...mail, moreTo: ["mo@y.test"], cc: ["kit@z.test"] })).toEqual({ sent: true, missed: ["mo@y.test", "kit@z.test"] });
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ success: true, result: { delivered: [], permanent_bounces: [], queued: ["rosa@x.test"], suppressed_recipients: [] } })));
    expect(await sendEmail(mail)).toEqual({ sent: true });
  });

  it("sends From an admin Mail sender with its display name, and offers that address in the footer (TWCN-25)", async () => {
    vi.stubEnv("EMAIL_FROM", "hello@thewomenscollective.club");
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true })));
    await sendEmail({ ...mail, look: { reply: true }, from: { address: "northbrooklyn@thewomenscollective.club", name: "The Women's Collective — North Brooklyn" } });
    await sendEmail({ ...mail, from: { address: "queens@thewomenscollective.club" } });
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string) as Record<string, unknown>);
    expect(bodies[0]!.from).toEqual({ address: "northbrooklyn@thewomenscollective.club", name: "The Women's Collective — North Brooklyn" });
    expect(bodies[0]!.html).toContain("mailto:northbrooklyn@thewomenscollective.club");
    expect(bodies[0]!.html).not.toContain("hello@thewomenscollective.club");
    expect(bodies[1]!.from).toEqual({ address: "queens@thewomenscollective.club" });
  });

  it("heads a constellation address's mail with that constellation's logo, inline; info@, support@ and hello@ keep the club's (TWCN-27)", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ success: true })));
    await sendEmail({ ...mail, look: { reply: true }, from: { address: "northbrooklyn@thewomenscollective.club", name: "The Women's Collective — North Brooklyn" } });
    await sendEmail({ ...mail, from: { address: "downtown@thewomenscollective.club" }, attachments: [{ filename: "plan.pdf", type: "application/pdf", content: "JVBERi0x" }] });
    await sendEmail({ ...mail, look: { reply: true }, from: { address: "support@thewomenscollective.club" } });
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string) as { html: string; attachments: Record<string, string>[] });
    expect(bodies[0]!.html).toContain('src="cid:twc-logo-nb"');
    expect(bodies[0]!.html).toContain('alt="The Women’s Collective — North Brooklyn"');
    expect(bodies[0]!.attachments).toEqual([{ content: CONSTELLATION_LOGO_PNG_BASE64.nb, content_id: "twc-logo-nb", disposition: "inline", filename: "the-womens-collective-north-brooklyn.png", type: "image/png" }]);
    expect(bodies[1]!.html).toContain('src="cid:twc-logo-downtown"');
    expect(bodies[1]!.attachments.map((a) => [a.content_id, a.disposition])).toEqual([["twc-logo-downtown", "inline"], [undefined, "attachment"]]);
    expect(bodies[2]!.html).toContain('src="cid:twc-logo"');
    expect(bodies[2]!.attachments).toEqual([{ content: EMAIL_LOGO_PNG_BASE64, content_id: "twc-logo", disposition: "inline", filename: "the-womens-collective.png", type: "image/png" }]);
  });

  it("heads a mail about one constellation with its name in words, so sends no logo; its own files still go, and none means no attachments at all", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ success: true })));
    await sendEmail({ ...mail, look: { kind: "admin.application", constellation: "wq" } });
    await sendEmail({ ...mail, look: { kind: "admin.application", constellation: "wq" }, attachments: [{ filename: "plan.pdf", type: "application/pdf", content: "JVBERi0x" }] });
    await sendEmail({ ...mail, look: { kind: "admin.application" } });
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string) as { html: string; attachments?: Record<string, string>[] });
    expect(bodies[0]!.html).toContain(">Western Queens Women’s Collective</td>");
    expect(bodies[0]!.html).not.toContain("cid:");
    expect("attachments" in bodies[0]!).toBe(false);
    expect(bodies[1]!.attachments?.map((a) => [a.content_id, a.disposition])).toEqual([[undefined, "attachment"]]);
    expect(bodies[2]!.html).toContain("cid:twc-logo");
    expect(bodies[2]!.attachments?.map((a) => a.content_id)).toEqual(["twc-logo"]);
  });

  it.each(["hello@thewomenscollective.club", "Club <hello@thewomenscollective.club>"])("uses EMAIL_FROM when set (%s), under the club's name", async (from) => {
    vi.stubEnv("EMAIL_FROM", from);
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true })));
    await sendEmail(mail);
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string) as { from: unknown; html: string };
    expect(body.from).toEqual({ address: "hello@thewomenscollective.club", name: "The Women's Collective" });
    expect(body.html).toContain('href="mailto:hello@thewomenscollective.club"');
  });

  it("returns not-configured in production without the Cloudflare settings, sending and logging nothing", async () => {
    vi.stubEnv("CF_EMAIL_API_TOKEN", "");
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    expect(await sendEmail(mail)).toEqual({ sent: false, reason: "not-configured" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("logs the whole email (with its link) to the console in development instead", async () => {
    vi.stubEnv("CF_EMAIL_ACCOUNT_ID", "");
    vi.stubEnv("NODE_ENV", "development");
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    expect(await sendEmail(mail)).toEqual({ sent: false, reason: "not-configured" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(log.mock.calls.flat().join("\n")).toContain("https://example.test/link");
  });

  it("reports a Cloudflare or network failure as send-failed, never echoing secrets", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: false, errors: [{ message: "cf-secret-token bad" }] }), { status: 400 }));
    const result = await sendEmail(mail);
    expect(result).toEqual({ sent: false, reason: "send-failed" });
    expect(JSON.stringify(result)).not.toContain("cf-secret-token");
    fetchMock.mockRejectedValue(new Error("offline"));
    expect(await sendEmail(mail)).toEqual({ sent: false, reason: "send-failed" });
  });

  it("reports Cloudflare's refusal of a suppressed recipient (10205) as suppressed: no retry can deliver it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: false, errors: [{ code: 10205, message: "email.sending.error.email.recipient_suppressed" }] }), { status: 400 }));
    expect(await sendEmail(mail)).toEqual({ sent: false, reason: "suppressed" });
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: false, errors: [{ code: 10202 }] }), { status: 400 }));
    expect(await sendEmail(mail)).toEqual({ sent: false, reason: "send-failed" });
  });

  describe("a send that fails or hangs", () => {
    const lines = () => vi.mocked(console.error).mock.calls.map((call) => call.join(" "));
    // What fetch does with a server that never answers: nothing, until its signal aborts.
    const hang = (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason as Error)));
    const timeout = () => {
      const stop = new AbortController();
      const spy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(stop.signal);
      return { spy, fire: () => stop.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError")) };
    };

    beforeEach(() => {
      vi.spyOn(console, "error").mockImplementation(() => {});
    });

    it("gives up on a hanging send after 10 seconds, with one log line", async () => {
      const { spy, fire } = timeout();
      fetchMock.mockImplementation(hang);
      let settled = false;
      const pending = sendEmail(mail).finally(() => { settled = true; });
      await new Promise((done) => setTimeout(done, 10));
      expect(settled).toBe(false);
      fire();
      expect(await pending).toEqual({ sent: false, reason: "send-failed" });
      expect(SEND_TIMEOUT_MS).toBe(10_000);
      expect(spy).toHaveBeenCalledExactlyOnceWith(10_000);
      expect((fetchMock.mock.calls[0][1] as RequestInit).signal).toBe(spy.mock.results[0].value);
      expect(lines()).toEqual(["[email] send failed (status none, code timeout)"]);
    });

    it("gives up the same way when the answer starts and its body never ends", async () => {
      const { fire } = timeout();
      fetchMock.mockImplementation((_url: string, init: RequestInit) => {
        const body = new ReadableStream({ start: (stream) => init.signal!.addEventListener("abort", () => stream.error(init.signal!.reason)) });
        return Promise.resolve(new Response(body, { status: 200 }));
      });
      const pending = sendEmail(mail);
      await new Promise((done) => setTimeout(done, 10));
      fire();
      expect(await pending).toEqual({ sent: false, reason: "send-failed" });
      expect(lines()).toEqual(["[email] send failed (status 200, code timeout)"]);
    });

    it("logs a refused send as one line of status and code: no address, subject, token or provider message", async () => {
      fetchMock.mockResolvedValue(new Response(
        JSON.stringify({ success: false, errors: [{ code: 10001, message: "rosa@x.test rejected for cf-secret-token" }, { code: 7 }] }),
        { status: 403 },
      ));
      expect(await sendEmail(mail)).toEqual({ sent: false, reason: "send-failed" });
      expect(lines()).toEqual(["[email] send failed (status 403, code 10001)"]);
    });

    it("logs an answer that isn't the API's JSON by its status alone", async () => {
      fetchMock.mockResolvedValue(new Response("<html>rosa@x.test Bad gateway</html>", { status: 502 }));
      expect(await sendEmail(mail)).toEqual({ sent: false, reason: "send-failed" });
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: false, errors: [{ code: "rosa@x.test said no" }] }), { status: 400 }));
      expect(await sendEmail(mail)).toEqual({ sent: false, reason: "send-failed" });
      expect(lines()).toEqual(["[email] send failed (status 502, code none)", "[email] send failed (status 400, code none)"]);
    });

    it("logs a send that never reached Cloudflare by Node's error code, or as network", async () => {
      fetchMock.mockRejectedValue(new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo ENOTFOUND api.cloudflare.com"), { code: "ENOTFOUND" }) }));
      expect(await sendEmail(mail)).toEqual({ sent: false, reason: "send-failed" });
      fetchMock.mockRejectedValue(new Error("offline, sending to rosa@x.test"));
      expect(await sendEmail(mail)).toEqual({ sent: false, reason: "send-failed" });
      expect(lines()).toEqual(["[email] send failed (status none, code ENOTFOUND)", "[email] send failed (status none, code network)"]);
      for (const line of lines()) expect(line).not.toMatch(/rosa|x\.test|Hello|cf-secret-token|acct-123/);
    });

    it("logs nothing for a send that worked", async () => {
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true })));
      expect(await sendEmail(mail)).toEqual({ sent: true });
      expect(lines()).toEqual([]);
    });
  });
});
