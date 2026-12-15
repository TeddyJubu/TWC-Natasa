// Starts the built app (`node server.mjs` over dist/) on a free port with a scratch DATA_DIR, the way production
// runs it, for the built-server suite (`bun run test:built`). Nothing here imports the app's source: the suite
// only speaks HTTP to the build.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
/** The public origin the server is told it has (links, Better Auth's trusted origin); nothing is fetched from it. */
export const APP_ORIGIN = "https://built.test";

export type BuiltServer = {
  /** Where the server listens, e.g. `http://127.0.0.1:51234`. */
  origin: string;
  /** The scratch DATA_DIR (its database and uploads), removed by `stop()`. */
  dataDir: string;
  /** The preview PIN this server was started with, if any. */
  pin: string | undefined;
  /** Everything the process has printed so far. */
  log: () => string;
  /** The server process's id (the load check samples its memory). */
  pid: number;
  /** With `mail`: every mail the site has sent so far, in order. */
  mails: () => { to: string; subject: string; text: string }[];
  stop: () => Promise<void>;
};

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Starts the build and waits for /healthz. `withPin` sets a random preview PIN (returned as `pin`), so the PIN
 * gate is in front of everything. `cal` is the origin of a stand-in Cal API it reads events from. `beehiiv` is the
 * origin of a stand-in Beehiiv: the server gets keys for it, and `redirect-beehiiv.mjs`, loaded before the app, sends its
 * calls to api.beehiiv.com there (the app always names the real host). The environment is built from scratch: no setting of the developer's shell or of
 * CI reaches the server, and the secret and PIN are random per run (names as data, so the secret scan of tracked
 * files, src/app/secrets.test.ts, never reads an assignment here). `env` adds or replaces settings, by name.
 */
export async function startBuiltServer({ withPin = false, cal, beehiiv, mail = false, env: more = {}, wrap = [] }: {
  withPin?: boolean;
  cal?: string;
  beehiiv?: string;
  /** Email "sent" to a file instead of Cloudflare (`capture-mail.mjs`), read back with `mails()`. */
  mail?: boolean;
  /** More settings for the server's environment (the load check's Cal web address). */
  env?: Record<string, string>;
  /** A command the server is started under, which must exec it (the load check's `taskset -c 0-3`). */
  wrap?: string[];
} = {}): Promise<BuiltServer> {
  // The server is started with the runtime this suite runs on. Production runs it on Node, so a run under Bun
  // (`bun --bun`) would test something else.
  if (process.versions.bun) throw new Error("Run this suite on Node (`bun run test:built`, not `bun --bun`): production runs server.mjs on Node.");
  if (!existsSync(join(ROOT, "dist/server/server.js")) || !existsSync(join(ROOT, "dist/client"))) {
    throw new Error("No build in dist/: run `bun run build` first. This suite tests the built server, so it runs after the build.");
  }
  const dataDir = mkdtempSync(join(tmpdir(), "twc-built-"));
  const port = await freePort();
  const pin = withPin ? randomBytes(6).toString("hex") : undefined;
  const settings: [string, string | undefined][] = [
    ["PATH", process.env.PATH],
    ["HOME", process.env.HOME],
    ["NODE_ENV", "production"],
    ["HOST", "127.0.0.1"],
    ["PORT", String(port)],
    ["DATA_DIR", dataDir],
    ["APP_URL", APP_ORIGIN],
    ["BETTER_AUTH_SECRET", randomBytes(32).toString("base64")],
    ["SITE_PIN", pin],
    ["CAL_API_URL", cal],
    ["CAL_API_KEY", cal && randomBytes(16).toString("hex")],
    ["BEEHIIV_API_KEY", beehiiv && randomBytes(16).toString("hex")],
    ["BEEHIIV_PUBLICATION_ID", beehiiv && "pub_built_test"],
    ["TEST_BEEHIIV_ORIGIN", beehiiv],
    ["CF_EMAIL_ACCOUNT_ID", mail ? "test-account" : undefined],
    ["CF_EMAIL_API_TOKEN", mail ? randomBytes(16).toString("hex") : undefined],
    ["TEST_MAIL_FILE", mail ? join(dataDir, "test-mail.jsonl") : undefined],
    // srvx waits this many seconds for open connections when it is stopped (default 5).
    ["SERVER_SHUTDOWN_TIMEOUT", "1"],
  ];
  const env = { ...Object.fromEntries(settings.filter((entry): entry is [string, string] => entry[1] !== undefined)), ...more };
  const preload = [
    ...(beehiiv ? ["--import", join(ROOT, "test-built/redirect-beehiiv.mjs")] : []),
    ...(mail ? ["--import", join(ROOT, "test-built/capture-mail.mjs")] : []),
  ];
  const [command, ...args] = [...wrap, process.execPath, ...preload, "server.mjs"];
  const child = spawn(command!, args, { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (chunk) => (log += chunk));
  child.stderr.on("data", (chunk) => (log += chunk));
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));

  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      const killer = setTimeout(() => child.kill("SIGKILL"), 5000);
      await exited;
      clearTimeout(killer);
    }
    rmSync(dataDir, { recursive: true, force: true });
  };

  const origin = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;
  for (;;) {
    if (child.exitCode !== null || child.signalCode !== null) {
      await stop();
      throw new Error(`The built server exited before it answered /healthz:\n${log}`);
    }
    const status = await fetch(`${origin}/healthz`, { signal: AbortSignal.timeout(2000) }).then((r) => r.status, () => 0);
    if (status === 200) break;
    if (Date.now() > deadline) {
      await stop();
      throw new Error(`The built server did not answer /healthz within 30 s (last status ${status}):\n${log}`);
    }
    await sleep(100);
  }
  const mailFile = join(dataDir, "test-mail.jsonl");
  const mails = () => (mail && existsSync(mailFile) ? readFileSync(mailFile, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
  return { origin, dataDir, pin, log: () => log, pid: child.pid!, mails, stop };
}
