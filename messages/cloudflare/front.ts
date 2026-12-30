// What stands in front of the one container (docs/agents/messages.md): it starts it, waits until it answers, and passes
// every request and socket on as they came. It decides nothing about who may do what, and logs no address.
import { SENTENCE } from "../src/errors.ts";

/** Where a request that came over plain http is sent instead, else null: our own address answers both, and words and tokens go over https only. */
export function overHttps(request: Request): Response | null {
  if (!request.url.startsWith("http:")) return null;
  return new Response(null, { status: 308, headers: { Location: request.url.replace("http:", "https:"), "Cache-Control": "no-store" } });
}

/** What is used of Cloudflare's `ctx.container` (https://developers.cloudflare.com/containers/api/durable-object-container/). */
export type ContainerLike = {
  readonly running: boolean;
  /** Each named image of the deployment (wrangler.jsonc), by its digest. */
  readonly images: { service: string };
  start(options: { image: string; instance: string; env: Record<string, string>; enableInternet: boolean }): void;
  signal(signal: number): void;
  destroy(): Promise<void>;
  monitor(): Promise<unknown>;
  setInactivityTimeout(ms: number): Promise<void>;
  getTcpPort(port: number): { fetch(request: Request): Promise<Response> };
};

export type FrontOptions = {
  container: ContainerLike;
  /** The container's environment (api/container.ts). */
  env: Record<string, string>;
  /** What the running container was started with, kept where it outlives this object. */
  started: { get: () => Promise<string | undefined>; put: (stamp: string) => Promise<unknown> };
  /** Keeps the object alive for a promise. */
  waitUntil: (p: Promise<unknown>) => void;
  log?: (line: string) => void;
  pause?: (ms: number) => Promise<void>;
};

export const PORT = 8080;
/** 1/16 of a processor and 256 MiB (messages/cloudflare/Dockerfile keeps the heap under it). */
export const INSTANCE = "lite";
/** With no request and no socket for this long the container stops, and costs nothing until the next one. */
export const IDLE_MS = 10 * 60_000;
/** Tries to reach a container that is starting, and the time between them: 30 seconds in all. */
export const TRIES = 120;
export const TRY_EVERY_MS = 250;
/** Tries (10 seconds) an outdated container gets to end by itself; it ends within 8 (api/container.ts). */
export const DRAIN_TRIES = 40;

/** One line for an image and an environment, which holds none of its values: another line is another deployment. */
async function stampOf(image: string, env: Record<string, string>): Promise<string> {
  const text = JSON.stringify([image, INSTANCE, Object.entries(env).sort(([a], [b]) => (a < b ? -1 : 1))]);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

export class Front {
  private readonly o: Required<FrontOptions>;
  private up = false;
  private starting: Promise<void> | null = null;
  private watching = false;
  /** The running container is another deployment's, and has been told to end. */
  private outdated = false;

  constructor(options: FrontOptions) {
    this.o = { log: (line) => console.error(line), pause: (ms) => new Promise((r) => setTimeout(r, ms)), ...options };
  }

  /**
   * This object was made anew over a container that still runs. Its time limit went with the last one; and after a deploy
   * it is the old image or environment, which Cloudflare leaves running until this ends it.
   */
  async resume(): Promise<void> {
    if (!this.o.container.running) return;
    this.watch();
    try {
      if ((await this.o.started.get()) !== (await stampOf(this.o.container.images.service, this.o.env))) {
        this.outdated = true;
        this.o.container.signal(15);
      } else await this.o.container.setInactivityTimeout(IDLE_MS);
    } catch { this.o.log("[messages] the running container could not be taken over"); } // it ended just now: the next request starts one
  }

  async fetch(request: Request): Promise<Response> {
    try {
      if (!this.up || !this.o.container.running) await (this.starting ??= this.start().finally(() => { this.starting = null; }));
      return await this.pass(request);
    } catch {
      // Never sent again from here: a write may have arrived. The page tries again itself, with the same key.
      this.up = false;
      this.o.log("[messages] the container did not answer");
      return Response.json({ error: SENTENCE.FAILED, code: "FAILED" }, { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "2" } });
    }
  }

  private pass(request: Request): Promise<Response> {
    // The address keeps its host (the demo compares it with the Origin); inside, it is plain http.
    const url = new URL(request.url);
    url.protocol = "http:";
    return this.o.container.getTcpPort(PORT).fetch(new Request(url, request));
  }

  private async start(): Promise<void> {
    const { container } = this.o;
    for (let i = 0; i < TRIES; i++) {
      if (this.outdated && container.running) {
        if (i >= DRAIN_TRIES) await container.destroy();
        await this.o.pause(TRY_EVERY_MS);
        continue;
      }
      // Asked each time: one may end while it is waited for.
      if (!container.running) {
        this.outdated = false;
        const image = container.images.service;
        await this.o.started.put(await stampOf(image, this.o.env));
        container.start({ image, instance: INSTANCE, env: this.o.env, enableInternet: true });
        await container.setInactivityTimeout(IDLE_MS);
      }
      this.watch();
      try {
        // Any answer will do: this address is nobody's, so it is a 404 that never reaches the database.
        const r = await container.getTcpPort(PORT).fetch(new Request("http://container/up", { signal: AbortSignal.timeout(2_000) }));
        await r.body?.cancel();
        this.up = true;
        return;
      } catch { await this.o.pause(TRY_EVERY_MS); }
    }
    throw new Error("not up");
  }

  private watch(): void {
    if (this.watching) return;
    this.watching = true;
    const over = (line: string) => () => { this.watching = false; this.up = false; this.o.log(line); };
    this.o.waitUntil(this.o.container.monitor().then(over("[messages] the container stopped"), over("[messages] the container failed")));
  }
}
