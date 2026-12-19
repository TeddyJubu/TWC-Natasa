// The body limit on the stream (task S-2b): server.mjs hands the app its request through withBodyLimit
// (src/server/edge.ts), so a body that states no length is cut off at its path's limit, not only at srvx's ceiling.
// What must still work is checked first: sign-up and sign-in, a member's portrait, and a newsfeed post at its limit.
import { request as httpRequest } from "node:http";
import { connect } from "node:net";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_ORIGIN, startBuiltServer, type BuiltServer } from "./harness";

const MB = 1024 * 1024;
const SAME_ORIGIN = { "Sec-Fetch-Site": "same-origin" };
/** A 1×1 PNG, the smallest real image the upload checks accept. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

/**
 * POSTs `size` bytes as a JSON string with no Content-Length (chunked) on a connection of its own (no keep-alive pool,
 * so no test inherits another's socket), and resolves with the status, or 0 when no answer arrived at all.
 */
function chunked(server: BuiltServer, path: string, size: number, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string }>((resolve) => {
    const req = httpRequest(`${server.origin}${path}`, {
      method: "POST",
      agent: false,
      headers: { "Content-Type": "application/json", "Transfer-Encoding": "chunked", Origin: APP_ORIGIN, ...SAME_ORIGIN, ...headers },
    }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      res.on("error", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", () => resolve({ status: 0, body: "" }));
    const head = '{"email":"nobody@example.test","password":"';
    const tail = '"}';
    const chunk = Buffer.alloc(64 * 1024, 32);
    let left = size - head.length - tail.length;
    req.write(head);
    const pump = () => {
      while (left > 0) {
        const piece = left >= chunk.length ? chunk : chunk.subarray(0, left);
        left -= piece.length;
        if (!req.write(piece)) return void req.once("drain", pump);
      }
      req.end(tail);
    };
    pump();
  });
}

/** A POST server function's id in this build (its default sha256 id), read from the server's function manifest. */
function functionId(name: string): string {
  const manifest = readFileSync(join(process.cwd(), "dist/server/server.js"), "utf8");
  const id = new RegExp(`"([0-9a-f]{64})": \\{\\s*functionName: "${name}_createServerFn_handler"`).exec(manifest)?.[1];
  if (!id) throw new Error(`no function ${name} in dist/server/server.js`);
  return id;
}

/**
 * On one keep-alive connection: a 5 MB post to /api/feed with no session, which the route refuses before reading it,
 * then GET /healthz. Resolves with both status lines, or what arrived before the connection closed or 3 s passed.
 */
function refusedThenNext(server: BuiltServer, chunkedBody: boolean) {
  const { hostname, port } = new URL(server.origin);
  return new Promise<string[]>((resolve) => {
    const socket = connect(Number(port), hostname);
    let seen = "";
    const statuses = () => [...seen.matchAll(/HTTP\/1\.1 (\d+)/g)].map((m) => m[1]);
    const done = () => { clearTimeout(timer); socket.destroy(); resolve(statuses()); };
    const timer = setTimeout(done, 3000);
    socket.on("error", () => undefined);
    socket.on("close", done);
    socket.on("data", (data) => {
      seen += data.toString("latin1");
      const got = statuses();
      if (got.length === 1 && !seen.includes("GET-SENT")) {
        seen += "GET-SENT";
        socket.write(`GET /healthz HTTP/1.1\r\nHost: ${hostname}\r\n\r\n`);
      }
      if (got.length === 2) done();
    });
    const body = Buffer.alloc(5 * MB, 97);
    socket.write(`POST /api/feed HTTP/1.1\r\nHost: ${hostname}\r\nOrigin: ${APP_ORIGIN}\r\nContent-Type: multipart/form-data; boundary=x\r\n`);
    if (chunkedBody) socket.write(`Transfer-Encoding: chunked\r\n\r\n${body.length.toString(16)}\r\n`);
    else socket.write(`Content-Length: ${body.length}\r\n\r\n`);
    socket.write(body);
    if (chunkedBody) socket.write("\r\n0\r\n\r\n");
  });
}

describe("the body limit on the stream", () => {
  let server: BuiltServer;
  let cookie = "";
  const json = (path: string, body: unknown) =>
    fetch(`${server.origin}${path}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: APP_ORIGIN }, body: JSON.stringify(body) });
  const upload = (path: string, form: FormData) => fetch(`${server.origin}${path}`, { method: "POST", headers: { Cookie: cookie, ...SAME_ORIGIN }, body: form });

  beforeAll(async () => {
    server = await startBuiltServer();
  });
  afterAll(() => server?.stop());

  it("still signs a member up and in", async () => {
    const account = { name: "Body Limit", email: "body-limit@example.test", password: `pw-${crypto.randomUUID()}` };
    expect((await json("/api/auth/sign-up/email", account)).status).toBe(200);
    // Verified and approved the way an admin's approval would leave her, straight in the scratch database.
    const db = new DatabaseSync(join(server.dataDir, "twc.db"));
    try {
      db.prepare(`update "user" set emailVerified = 1 where email = ?`).run(account.email);
      db.prepare(`update profiles set status = 'approved', neighborhood = 'Astoria' where id = (select id from "user" where email = ?)`).run(account.email);
    } finally {
      db.close();
    }
    const signIn = await json("/api/auth/sign-in/email", { email: account.email, password: account.password });
    expect(signIn.status).toBe(200);
    cookie = signIn.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    expect(cookie).toContain("session_token");
  });

  it("still takes a portrait upload", async () => {
    const form = new FormData();
    form.set("kind", "avatar");
    form.set("file", new Blob([PNG], { type: "image/png" }), "portrait.png");
    const response = await upload("/api/images", form);
    expect(response.status).toBe(200);
    expect(await response.json()).toHaveProperty("id");
  });

  it("still takes a newsfeed post at its limit: four photos of 5 MB each", async () => {
    const photo = Buffer.concat([PNG, Buffer.alloc(5 * MB - PNG.length)]);
    const form = new FormData();
    form.set("kind", "update");
    form.set("body", "Four photos at the limit.");
    for (let i = 0; i < 4; i++) {
      form.append("photo", new Blob([photo], { type: "image/png" }), `photo-${i}.png`);
      form.append("alt", `Photo ${i + 1}`);
    }
    const response = await upload("/api/feed", form);
    expect(response.status).toBe(200);
    expect(await response.json()).toHaveProperty("id");
  });

  it("refuses a member's photo over 5 MB that reaches the server unshrunk (a browser that couldn't resize it), with the page's words", async () => {
    const photo = Buffer.concat([PNG, Buffer.alloc(8.5 * MB - PNG.length)]);
    const form = new FormData();
    form.set("kind", "update");
    form.set("body", "An 8.5 MB photo straight off a camera.");
    form.append("photo", new Blob([photo], { type: "image/png" }), "camera.png");
    form.append("alt", "");
    const response = await upload("/api/feed", form);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "That image is over 5 MB. Please choose a smaller one." });
  });

  it("refuses a member's post over the feed's limit from its stated length, at the edge, before reading it", async () => {
    const response = await fetch(`${server.origin}/api/feed`, {
      method: "POST", headers: { Cookie: cookie, ...SAME_ORIGIN, "Content-Type": "multipart/form-data; boundary=x" },
      body: Buffer.alloc(4 * 5 * MB + 65 * 1024, 97),
    });
    expect(response.status).toBe(413);
  });

  it("reads a chunked body under its path's limit", async () => {
    // Better Auth read the whole body: its answer is about the password it found in it.
    const answer = await chunked(server, "/api/auth/sign-in/email", 200 * 1024);
    expect(answer.status).toBe(400);
    expect(answer.body).toContain("PASSWORD_TOO_LONG");
  });

  it("cuts off a chunked body over its path's limit: sign-in and a server function take 1 MB", async () => {
    const signIn = await chunked(server, "/api/auth/sign-in/email", 2 * MB);
    expect(signIn.status).toBe(413);
    expect(signIn.body).toBe("That’s too large to send.");
    // A POST function (an admin's, refused only after Start has read its payload), so the body is read.
    const fn = await chunked(server, `/_serverFn/${functionId("setFormOpenFn")}`, 2 * MB, { "x-tsr-serverFn": "true", Accept: "application/json" });
    expect(fn.status).toBe(413);
    expect(fn.body).toBe("That’s too large to send.");
    // The server is still up and answering.
    expect((await fetch(`${server.origin}/healthz`)).status).toBe(200);
  });

  it.each([false, true])("leaves a refused, unread body for Node to discard, so the connection's next request is answered (chunked: %s)", async (chunkedBody) => {
    const [refused, next] = await refusedThenNext(server, chunkedBody);
    expect(Number(refused)).toBeGreaterThanOrEqual(400);
    expect(next).toBe("200");
  });

  it("still refuses a chunked upload at the route itself, which needs a stated length", async () => {
    expect((await chunked(server, "/api/images", 1024, { Cookie: cookie })).status).toBe(411);
  });
});
