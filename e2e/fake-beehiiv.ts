// A stand-in for Beehiiv's subscriptions API, for the forms pass (e2e/forms-pass.spec.ts): create (honouring
// reactivate_existing) and find by email, each call kept for the test to read. Every other call is a 404.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type FakeBeehiiv = { origin: string; created: () => string[]; stop: () => Promise<void> };

export async function startFakeBeehiiv(): Promise<FakeBeehiiv> {
  const list = new Map<string, { id: string; email: string; status: "active" }>();
  const created: string[] = [];
  const server: Server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      const url = new URL(request.url ?? "/", "http://beehiiv.test");
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
      response.setHeader("content-type", "application/json");
      const send = (status: number, data: unknown) => { response.statusCode = status; response.end(JSON.stringify(data)); };
      const base = /^\/v2\/publications\/[^/]+\/subscriptions(?:\/(.+))?$/.exec(url.pathname);
      if (!base || request.headers.authorization?.startsWith("Bearer ") !== true) return send(404, { errors: [{ message: "Not found" }] });
      const rest = base[1];
      if (request.method === "POST" && !rest) {
        const email = String(body?.email).toLowerCase();
        const made = list.get(email) ?? { id: `sub_${list.size + 1}`, email, status: "active" as const };
        list.set(email, made);
        created.push(email);
        return send(201, { data: made });
      }
      const byEmail = rest && /^by_email\/(.+)$/.exec(rest);
      if (request.method === "GET" && byEmail) {
        const found = list.get(decodeURIComponent(byEmail[1]!).toLowerCase());
        return found ? send(200, { data: found }) : send(404, { errors: [{ message: "Not found" }] });
      }
      return send(404, { errors: [{ message: "Not found" }] });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, created: () => [...created], stop: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}
