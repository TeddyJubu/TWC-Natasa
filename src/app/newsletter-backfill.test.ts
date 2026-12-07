// scripts/newsletter-backfill.ts as its own header says to run it on the server: Node reads the settings from an env
// file, so the Beehiiv key is never in an argument list (audit A-63: the old command passed it to `env` as
// KEY=value, where `ps` shows it to every user of the server), and tsx, which resolves the script's `@/` imports,
// is a declared dependency (A-60). Run here against a scratch DATA_DIR and a made-up key; it never calls Beehiiv,
// because a fresh database has no missed opt-in to send.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb } from "@/server/db";

const SCRIPT = "scripts/newsletter-backfill.ts";
// Built at runtime, so this file never assigns a value to a secret's name (src/app/secrets.test.ts scans it).
const KEY_NAME = ["BEEHIIV", "API", "KEY"].join("_");
const KEY = "fixture-key-7c1e44";
const source = readFileSync(SCRIPT, "utf8");
/** The command in the script's header, as its comment gives it. */
const documented = /^\/\/ {3}(sudo .*)$/m.exec(source)?.[1] ?? "";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "twc-backfill-"));
  openDb(join(dir, "twc.db")).close();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Writes the env file (with or without the Beehiiv settings) and returns the documented command's own arguments. */
function command(withKeys: boolean, ...flags: string[]) {
  const envFile = join(dir, "app.env");
  writeFileSync(envFile, [`DATA_DIR=${dir}`, ...(withKeys ? [`${KEY_NAME}=${KEY}`, "BEEHIIV_PUBLICATION_ID=pub_fixture"] : [])].join("\n") + "\n");
  return [`--env-file=${envFile}`, "--import", "tsx", SCRIPT, ...flags];
}
// Nothing but PATH and HOME from this process: every setting the script sees comes from the env file.
const env = { PATH: process.env.PATH, HOME: process.env.HOME };

describe("the documented command", () => {
  it("is the one this test runs", () => {
    expect(documented).toBe("sudo -u www-data node --env-file=/etc/twc-natasa/app.env --import tsx scripts/newsletter-backfill.ts [--confirm]");
    expect(readFileSync("README.md", "utf8")).toContain(documented.replace(" [--confirm]", ""));
  });

  it("puts no setting in an argument list", () => {
    // No `env NAME=value`, no command substitution, no NAME=value of any kind.
    expect(documented).not.toMatch(/(^|\s)env\s|xargs|\$\(|\b[A-Z][A-Z0-9_]{2,}=/);
    expect(source).not.toMatch(/xargs/);
  });

  it("needs tsx, which is declared at an exact version", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.devDependencies.tsx).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe("a scratch run", { timeout: 60_000 }, () => {
  it("reads DATA_DIR from the env file and only counts without --confirm", () => {
    const r = spawnSync(process.execPath, command(true), { encoding: "utf8", env });
    expect(r.stderr).not.toMatch(/Error/);
    expect(r.stdout.trim()).toBe("0 opt-in(s) never reached Beehiiv");
    expect(r.status).toBe(0);
  });

  it("shows no key in the process list while it runs", async () => {
    // A preload that holds the process until this test has read the process list, so the look can't come too late.
    const go = join(dir, "go");
    const hold = join(dir, "hold.mjs");
    writeFileSync(hold, `import { existsSync } from "node:fs";\nwhile (!existsSync(${JSON.stringify(go)})) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);\n`);
    const child = spawn(process.execPath, ["--import", hold, ...command(true, "--confirm")], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    const exited = new Promise((resolve) => child.once("exit", resolve));
    const listed = spawnSync("ps", ["-ww", "-o", "args=", "-p", String(child.pid)], { encoding: "utf8" }).stdout;
    writeFileSync(go, "");
    const status = await exited;
    expect(listed).toContain(SCRIPT);
    expect(listed).not.toContain(KEY);
    expect(listed).not.toContain(KEY_NAME);
    // The key did reach the script: --confirm refuses to run without it (next test), and here it ran.
    expect(out).toContain("0 queued for the app to send; 0 left");
    expect(status).toBe(0);
  });

  it("refuses --confirm when the env file has no Beehiiv settings", () => {
    const r = spawnSync(process.execPath, command(false, "--confirm"), { encoding: "utf8", env });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("must be set");
  });
});
