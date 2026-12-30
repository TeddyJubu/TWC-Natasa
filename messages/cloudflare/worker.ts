// The Worker Cloudflare runs (docs/agents/messages.md). Everyone is served by ONE container, so two members are always on the
// same instance; the Durable Object called `main` owns it. All that can be tested is in front.ts.
import { DurableObject } from "cloudflare:workers";
import { Front, overHttps, type ContainerLike } from "./front.ts";

type Env = {
  MESSAGES: { getByName(name: string, options?: { locationHint?: string }): { fetch(request: Request): Promise<Response> } };
  DATABASE_URL: string;
  DATABASE_URL_UNPOOLED?: string;
  MESSAGES_SECRET: string;
  ALLOWED_ORIGINS?: string;
  DEMO?: string;
};

const passed = ["DATABASE_URL", "DATABASE_URL_UNPOOLED", "MESSAGES_SECRET", "ALLOWED_ORIGINS", "DEMO"] as const;

export class MessagesContainer extends DurableObject<Env> {
  private readonly front: Front;
  constructor(ctx: DurableObject["ctx"], env: Env) {
    super(ctx, env);
    this.front = new Front({
      container: ctx.container as ContainerLike,
      env: Object.fromEntries(passed.flatMap((name) => (env[name] ? [[name, env[name]]] : []))),
      started: { get: () => ctx.storage.get<string>("started"), put: (stamp) => ctx.storage.put("started", stamp) },
      waitUntil: (p) => ctx.waitUntil(p),
    });
    void ctx.blockConcurrencyWhile(() => this.front.resume());
  }
  fetch(request: Request): Promise<Response> { return this.front.fetch(request); }
}

// `enam`: the east of North America, beside the database (us-east-1). Read when the object is first made.
export default { fetch: (request: Request, env: Env) => overHttps(request) ?? env.MESSAGES.getByName("main", { locationHint: "enam" }).fetch(request) };
