// The newsletter's way out, end to end on the built server against a stand-in Beehiiv (task M-8b, SYE-89): a site
// opt-in reaches Beehiiv once, never asking it to reactivate anyone; once she has left the list at Beehiiv, a second
// opt-in sends nothing; and deleting her account deletes her subscription there. Beehiiv is modelled as it behaves:
// an address it already holds is left as it is unless the request asks to reactivate it.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_ORIGIN, startBuiltServer, type BuiltServer } from "./harness";

type Call = { method: string; path: string; body: Record<string, unknown> | null };
type Subscriber = { id: string; email: string; status: "active" | "inactive" };

/** A stand-in for Beehiiv's subscriptions API: create (honouring reactivate_existing), find by email, delete. */
async function startFakeBeehiiv() {
  const calls: Call[] = [];
  const list = new Map<string, Subscriber>();
  const server: Server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      const url = new URL(request.url ?? "/", "http://beehiiv.test");
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
      calls.push({ method: request.method ?? "", path: url.pathname, body });
      response.setHeader("content-type", "application/json");
      const send = (status: number, data: unknown) => { response.statusCode = status; response.end(JSON.stringify(data)); };
      const base = /^\/v2\/publications\/pub_built_test\/subscriptions(?:\/(.+))?$/.exec(url.pathname);
      if (!base || request.headers.authorization?.startsWith("Bearer ") !== true) return send(404, { errors: [{ message: "Not found" }] });
      const rest = base[1];
      if (request.method === "POST" && !rest) {
        const email = String(body?.email).toLowerCase();
        const known = list.get(email);
        if (known) {
          if (body?.reactivate_existing === true) known.status = "active";
          return send(201, { data: known });
        }
        const made: Subscriber = { id: `sub_${list.size + 1}`, email, status: "active" };
        list.set(email, made);
        return send(201, { data: made });
      }
      const byEmail = rest && /^by_email\/(.+)$/.exec(rest);
      if (request.method === "GET" && byEmail) {
        const found = list.get(decodeURIComponent(byEmail[1]).toLowerCase());
        return found ? send(200, { data: found }) : send(404, { errors: [{ message: "Not found" }] });
      }
      if (request.method === "DELETE" && rest) {
        const found = [...list.values()].find((s) => s.id === rest);
        if (!found) return send(404, { errors: [{ message: "Not found" }] });
        list.delete(found.email);
        return send(204, null);
      }
      return send(404, { errors: [{ message: "Not found" }] });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, calls, list, stop: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const until = async (what: string, done: () => boolean, ms = 15_000) => {
  const deadline = Date.now() + ms;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};
/** Whether the outbox holds no Beehiiv work for the address still to do: each opt-in or deletion sent, failed or gone. */
const outboxEmpty = (server: BuiltServer, email: string) => {
  const db = new DatabaseSync(join(server.dataDir, "twc.db"), { readOnly: true });
  try {
    return (db.prepare("select count(*) as n from outbox where recipient = ? and kind in ('newsletter', 'unsubscribe') and status not in ('sent', 'failed', 'capped')").get(email) as { n: number }).n === 0;
  } finally {
    db.close();
  }
};

describe("the newsletter's way out against a stand-in Beehiiv (M-8b)", () => {
  let server: BuiltServer;
  let beehiiv: Awaited<ReturnType<typeof startFakeBeehiiv>>;
  const EMAIL = "leaving@example.test";
  const PASSWORD = `pw-${crypto.randomUUID()}`;
  const json = (path: string, body: unknown, cookie = "") =>
    fetch(`${server.origin}${path}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: APP_ORIGIN, "Sec-Fetch-Site": "same-origin", ...(cookie && { Cookie: cookie }) }, body: JSON.stringify(body) });
  const posts = () => beehiiv.calls.filter((c) => c.method === "POST");

  beforeAll(async () => {
    beehiiv = await startFakeBeehiiv();
    server = await startBuiltServer({ beehiiv: beehiiv.origin });
  });
  afterAll(async () => {
    await server?.stop();
    await beehiiv?.stop();
  });

  it("sends a site opt-in to Beehiiv once, asking for double opt-in and never to reactivate", async () => {
    expect((await json("/api/newsletter", { email: EMAIL, consent: true })).status).toBeLessThan(300);
    await until("the opt-in to reach Beehiiv", () => beehiiv.list.has(EMAIL));
    expect(posts()).toHaveLength(1);
    expect(posts()[0].body).toMatchObject({ email: EMAIL, reactivate_existing: false, double_opt_override: "on" });
  });

  it("once she has unsubscribed at Beehiiv, a second opt-in on the site sends nothing and she stays unsubscribed", async () => {
    beehiiv.list.get(EMAIL)!.status = "inactive";
    expect((await json("/api/newsletter", { email: EMAIL, consent: true })).status).toBeLessThan(300);
    expect((await json("/api/newsletter", { email: EMAIL.toUpperCase(), consent: true })).status).toBeLessThan(300);
    await until("the outbox to settle", () => outboxEmpty(server, EMAIL));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(posts()).toHaveLength(1);
    expect(beehiiv.list.get(EMAIL)?.status).toBe("inactive");
  });

  it("deleting her account deletes her subscription at Beehiiv, and nothing subscribes her again", async () => {
    expect((await json("/api/auth/sign-up/email", { name: "Leaving Member", email: EMAIL, password: PASSWORD })).status).toBe(200);
    const db = new DatabaseSync(join(server.dataDir, "twc.db"));
    try {
      db.prepare(`update "user" set emailVerified = 1 where email = ?`).run(EMAIL);
    } finally {
      db.close();
    }
    const signIn = await json("/api/auth/sign-in/email", { email: EMAIL, password: PASSWORD });
    expect(signIn.status).toBe(200);
    const cookie = signIn.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const deleted = await json("/api/auth/delete-user", { password: PASSWORD }, cookie);
    expect(deleted.status, await deleted.clone().text()).toBe(200);
    await until("her subscription to be deleted at Beehiiv", () => !beehiiv.list.has(EMAIL));
    const id = beehiiv.calls.find((c) => c.method === "GET")!;
    expect(id.path).toBe(`/v2/publications/pub_built_test/subscriptions/by_email/${encodeURIComponent(EMAIL)}`);
    expect(beehiiv.calls.filter((c) => c.method === "DELETE")).toEqual([{ method: "DELETE", path: "/v2/publications/pub_built_test/subscriptions/sub_1", body: null }]);
    await until("the outbox to settle", () => outboxEmpty(server, EMAIL));
    expect(posts()).toHaveLength(1);
    expect(beehiiv.calls.every((c) => c.body?.reactivate_existing !== true)).toBe(true);
  });
});
