// The little this folder uses of Cloudflare's runtime, instead of its types package (which redefines the whole DOM).
declare module "cloudflare:workers" {
  export abstract class DurableObject<Env = unknown> {
    constructor(ctx: DurableObject["ctx"], env: Env);
    readonly ctx: {
      container?: unknown;
      storage: { get<T>(key: string): Promise<T | undefined>; put(key: string, value: string): Promise<void> };
      waitUntil(p: Promise<unknown>): void;
      blockConcurrencyWhile<T>(run: () => Promise<T>): Promise<T>;
    };
    readonly env: Env;
  }
}
