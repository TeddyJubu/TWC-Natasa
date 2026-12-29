// `bun run lint` (SYE-81): ESLint over the whole repository, type-aware, in one process per group of directories, one
// after the other, each with HEAP_MB of heap. One process for everything kept about 2 GiB live at its 2 GiB heap and
// failed with "heap out of memory" as files were added: each file linted makes the type checker keep the types its
// rules asked about, so one process grows with every file, while a group pays for the program once and for its own
// files only. The groups together are `.`: the last takes everything the others don't. Each fails on a warning, as
// the one process did, and when its heap, live after a full collection (V8's --trace-gc), passes BUDGET_MB, so the
// margin under HEAP_MB is kept in CI long before the deploy gate runs out (src/app/gate-memory.test.ts holds these
// numbers against the gate's memory). The groups' peak resident sizes are printed beside it.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const HEAP_MB = 2048;
export const BUDGET_MB = 1536;
/** The first two parts of e2e: globs, so a file in neither is linted with the rest of e2e. */
const E2E_SERVERS = ["e2e/fake-*.ts"];
const E2E_ADMIN = ["e2e/admin-*.ts", "e2e/automations*.ts"];
export const GROUPS: { name: string; args: string[] }[] = [
  { name: "src/features/cal", args: ["src/features/cal"] },
  { name: "src/features/eve/ops", args: ["src/features/eve/ops"] },
  { name: "src/features/eve/genui/ui", args: ["src/features/eve/genui/ui"] },
  { name: "src/features/eve/genui/components a-f", args: ["src/features/eve/genui/components/[a-f]*.tsx"] },
  { name: "src/features/eve/genui/components g-z", args: ["src/features/eve/genui/components/[g-z]*.tsx"] },
  { name: "the rest of src/features/eve/genui", args: ["src/features/eve/genui", "--ignore-pattern", "src/features/eve/genui/ui/**", "--ignore-pattern", "src/features/eve/genui/components/[a-f]*.tsx", "--ignore-pattern", "src/features/eve/genui/components/[g-z]*.tsx"] },
  { name: "the rest of src/features/eve", args: ["src/features/eve", "--ignore-pattern", "src/features/eve/ops/**", "--ignore-pattern", "src/features/eve/genui/**"] },
  { name: "src/features/automations, mail and forms", args: ["src/features/automations", "src/features/mail", "src/features/forms"] },
  { name: "src/features/admin and billing", args: ["src/features/admin", "src/features/billing"] },
  { name: "src/features/lexicon and lexicon-ai", args: ["src/features/lexicon", "src/features/lexicon-ai"] },
  { name: "src/features/account, auth, applications, directory and members", args: ["src/features/account", "src/features/auth", "src/features/applications", "src/features/directory", "src/features/members"] },
  {
    name: "the rest of src/features",
    args: ["src/features", ...["cal", "eve", "admin", "billing", "automations", "mail", "forms", "lexicon", "lexicon-ai", "account", "auth", "applications", "directory", "members"].flatMap((dir) => ["--ignore-pattern", `src/features/${dir}/**`])],
  },
  { name: "src/app", args: ["src/app"] },
  { name: "src/routes and src/server", args: ["src/routes", "src/server"] },
  {
    name: "the rest of src",
    args: ["src", ...["features", "app", "routes", "server"].flatMap((dir) => ["--ignore-pattern", `src/${dir}/**`])],
  },
  { name: "e2e's stand-in servers", args: E2E_SERVERS },
  { name: "e2e's admin specs", args: E2E_ADMIN },
  { name: "the rest of e2e", args: ["e2e", ...[...E2E_SERVERS, ...E2E_ADMIN].flatMap((glob) => ["--ignore-pattern", glob])] },
  { name: "scripts", args: ["scripts"] },
  { name: "the messages service", args: ["messages/src", "messages/api", "messages/cloudflare", "messages/test"] },
  { name: "the messages demo", args: ["messages/demo"] },
  { name: "test-built, cal-contract and eve", args: ["test-built", "cal-contract", "eve"] },
  { name: "everything else", args: [".", ...["test-built", "cal-contract", "eve", "src", "e2e", "scripts", "messages/src", "messages/api", "messages/cloudflare", "messages/test", "messages/demo"].flatMap((dir) => ["--ignore-pattern", `${dir}/**`])] },
];

/** Writes the process's peak resident size (kB, as Node reports it on every platform) to LINT_RSS_FILE as it exits. */
const REPORT_RSS = "data:text/javascript," + encodeURIComponent(
  'process.on("exit", () => process.getBuiltinModule("node:fs").writeFileSync(process.env.LINT_RSS_FILE, String(process.resourceUsage().maxRSS)));',
);
/** One line of --trace-gc for a full collection: "[pid:addr]  1234 ms: Mark-Compact 1500.1 (1600.2) -> 900.3 (1650.4) MB, …". */
const FULL_GC = /^\[\d+:0x[0-9a-f]+\]\s+\d+ ms: Mark-Compact (?:\(reduce\) )?[\d.]+ \([\d.]+\) -> ([\d.]+) \(/;
const TRACE = /^\[\d+:0x[0-9a-f]+\]\s+\d+ ms: /;

/** The most heap a full collection left live, in MB, and the output with the collector's lines taken out. */
export function readTrace(stdout: string): { liveMb: number; output: string } {
  let liveMb = 0;
  const output = stdout.split("\n").filter((line) => {
    const full = FULL_GC.exec(line);
    if (full) liveMb = Math.max(liveMb, Number(full[1]));
    return !TRACE.test(line);
  }).join("\n");
  return { liveMb: Math.round(liveMb), output };
}

/** The groups a run takes: all of them, or with `--shard=1/2` every second one from the first (CI's lint job). */
export function shard(arg?: string): typeof GROUPS {
  if (arg === undefined) return GROUPS;
  const [, index, count] = (/^--shard=(\d+)\/(\d+)$/.exec(arg) ?? []).map(Number);
  if (!index || !count || index > count || count > GROUPS.length) throw new Error(`lint: expected --shard=<n>/<of>, got ${arg}`);
  return GROUPS.filter((_, i) => i % count === index - 1);
}

function main(groups: typeof GROUPS): number {
  const dir = mkdtempSync(join(tmpdir(), "twc-lint-"));
  let failed = false;
  try {
    for (const [i, group] of groups.entries()) {
      const rssFile = join(dir, String(i));
      const started = Date.now();
      const run = spawnSync(process.execPath, [
        `--max-old-space-size=${HEAP_MB}`, "--trace-gc", `--import=${REPORT_RSS}`, "node_modules/eslint/bin/eslint.js", "--max-warnings=0", ...group.args,
      ], { stdio: ["inherit", "pipe", "inherit"], encoding: "utf8", maxBuffer: 512 * 1024 * 1024, env: { ...process.env, LINT_RSS_FILE: rssFile } });
      const { liveMb, output } = readTrace(run.stdout ?? "");
      if (output.trim()) process.stdout.write(output.endsWith("\n") ? output : `${output}\n`);
      let rssMb: number | string = "?";
      try {
        rssMb = Math.round(Number(readFileSync(rssFile, "utf8")) / 1024);
      } catch {
        // No report: the process died before exiting normally (out of memory, a signal); its status says so below.
      }
      const result = run.status === 0 ? "passed" : `failed (${run.error?.message ?? run.signal ?? `exit ${run.status}`})`;
      console.log(`lint: ${group.name}: ${result}; heap live at most ${liveMb} MB of its ${BUDGET_MB} MB budget (${HEAP_MB} MB heap), peak resident ${rssMb} MB, ${((Date.now() - started) / 1000).toFixed(1)}s`);
      if (run.status !== 0) failed = true;
      else if (liveMb > BUDGET_MB) {
        console.error(`lint: ${group.name} kept ${liveMb} MB live, over its ${BUDGET_MB} MB budget: split the group in scripts/lint.ts before it runs out of heap.`);
        failed = true;
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return failed ? 1 : 0;
}

// Run as a script (any separator, any link in its path), never when a test imports it.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = main(shard(process.argv[2]));
