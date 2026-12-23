// The VPS scripts in deploy/twc-natasa/ (README "Backup" and "Hosting and deploy"), run here against fixtures with fake
// curl and rclone on PATH: the alert keeps its token off every command line, the backup never deletes and fails loudly,
// and the restore drill passes on a good copy and fails on a bad one without touching the live data.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb } from "@/server/db";

const SCRIPTS = resolve("deploy/twc-natasa");
const MIGRATIONS = resolve("db/migrations");
// Built at runtime, so this file never assigns a value to a secret's name (src/app/secrets.test.ts scans it).
const TOKEN_NAME = ["CF", "EMAIL", "API", "TOKEN"].join("_");
const TOKEN = "fixture-token-4f2a9c";
const today = new Date().toISOString().slice(0, 10).replaceAll("-", "");

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "twc-deploy-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A fake command on PATH: logs its arguments to `<name>.log`, then runs `body`. */
function fake(name: string, body = "") {
  const bin = join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  const file = join(bin, name);
  writeFileSync(file, `#!/bin/sh\nlog="${dir}/${name}.log"\nprintf 'ARGS %s\\n' "$*" >> "$log"\n${body}\n`);
  chmodSync(file, 0o755);
}
/** A fake docker for cal-postgres: pg_dump writes a dump, pg_restore --list reads one and lists a table's data. */
const fakeDocker = (dumpFails = false) => fake("docker", [
  'case "$*" in',
  `  *pg_dump*) ${dumpFails ? "echo 'pg_dump: connection refused' >&2; exit 1" : "printf 'PGDMP fixture'"} ;;`,
  '  *"pg_restore --list"*) grep -q PGDMP || exit 1; echo "215; 1259 16390 TABLE DATA public users cal" ;;',
  "esac",
].join("\n"));
/** Fake age and age-keygen for the backup key: -e writes a header naming the recipient, then the file; -d needs the
 * fixture key and that header. The key's own text decides, so a different key fails as age's would. */
const AGE_KEY = "AGE-SECRET-KEY-FIXTURE";
const AGE_HEADER = "age-encrypted-for age1fixture";
const fakeAge = () => {
  fake("age-keygen", `[ "$1" = -y ] && grep -qx ${AGE_KEY} "$2" && echo age1fixture`);
  fake("age", [
    "mode= out= key= recipient=",
    'while [ $# -gt 1 ]; do case $1 in -e) mode=e; shift ;; -d) mode=d; shift ;; -r) recipient=$2; shift 2 ;; -i) key=$2; shift 2 ;; -o) out=$2; shift 2 ;; *) break ;; esac; done',
    `if [ "$mode" = e ]; then [ "$recipient" = age1fixture ] || exit 1; { echo "${AGE_HEADER}"; cat "${"${1:--}"}"; } > "$out"; exit 0; fi`,
    `grep -qx ${AGE_KEY} "$key" || { echo "age: error: no identity matched any of the recipients" >&2; exit 1; }`,
    `{ IFS= read -r h; [ "$h" = "${AGE_HEADER}" ] || { echo "age: error: no identity matched any of the recipients" >&2; exit 1; }; cat; } < "\${1:-/dev/stdin}" > "\${out:-/dev/stdout}"`,
  ].join("\n"));
};
/** `file` encrypted the way the fake age does it, as `file.age`, and the plain file gone. */
const encrypt = (file: string) => {
  writeFileSync(`${file}.age`, Buffer.concat([Buffer.from(`${AGE_HEADER}\n`), readFileSync(file)]));
  rmSync(file);
};
const log = (name: string) => (existsSync(join(dir, `${name}.log`)) ? readFileSync(join(dir, `${name}.log`), "utf8") : "");

function run(script: string, args: string[], env: Record<string, string> = {}, input = "") {
  const r = spawnSync("bash", [join(SCRIPTS, script), ...args], {
    input,
    encoding: "utf8",
    env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}`, ...env },
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

/** A migrated database with one admin (or none), checkpointed and closed so the scripts' sqlite3 sees all of it. */
function fixtureDb(path: string, admin = true) {
  const db = openDb(path);
  db.exec(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('u1', 'Ada', 'ada@example.com', 1, '2026-01-01', '2026-01-01')`);
  if (admin) db.exec(`insert into user_roles (user_id, role) values ('u1', 'admin')`);
  db.exec("pragma wal_checkpoint(truncate)");
  db.close();
}

/** An uploads archive like the backup's: uploads/, and roster/ naming `photos` (which are written unless `missing`). */
function uploadsArchive(folder: string, archive: string, roster: { photos: string[]; missing?: string } | null = { photos: ["ada.webp"] }) {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(join(folder, "uploads/avatars/u1"), { recursive: true });
  writeFileSync(join(folder, "uploads/avatars/u1/a.webp"), "x");
  const parts = ["uploads"];
  if (roster) {
    mkdirSync(join(folder, "roster"));
    writeFileSync(join(folder, "roster/roster.json"), JSON.stringify({ members: roster.photos.map((file) => ({ name: file, file })) }));
    for (const p of roster.photos) if (p !== roster.missing) writeFileSync(join(folder, "roster", p), "p");
    parts.push("roster");
  }
  expect(spawnSync("tar", ["-C", folder, "-czf", archive, ...parts]).status).toBe(0);
}

describe("deploy/twc-natasa scripts", { timeout: 30_000 }, () => {
  // Under pipefail, `… | grep -q` fails whenever grep's early exit leaves the writer a SIGPIPE: it once read as "not
  // named" in the deploy's keep_only and removed the release the site was rolling back to (main's CI, run 47658000399).
  it("never end a pipeline in grep -q, which fails at random under pipefail", () => {
    const sigpipe = spawnSync("bash", ["-c", 'set -o pipefail; printf "%s\\n" a "$(head -c 300000 /dev/zero | tr "\\0" b)" | grep -qxF a'], { encoding: "utf8" });
    expect(sigpipe.status).toBe(141);
    for (const s of readdirSync(SCRIPTS).filter((f) => !f.includes("."))) {
      if (statSync(join(SCRIPTS, s)).isDirectory()) continue;
      const script = readFileSync(join(SCRIPTS, s), "utf8");
      if (!/pipefail/.test(script)) continue;
      // Comment lines blanked (so line numbers hold), then matched across lines: `producer |` may end one line.
      const code = script.split("\n").map((line) => (line.trimStart().startsWith("#") ? "" : line)).join("\n");
      const found = [...code.matchAll(/(?<!\|)\|(?!\|)[\s\\]*grep\s+-\w*q/g)].map((m) => `${s}:${code.slice(0, m.index).split("\n").length}`);
      expect(found).toEqual([]);
    }
  });

  it("parse", () => {
    for (const s of ["twc-natasa-alert", "twc-natasa-backup", "twc-natasa-cal-contract", "twc-natasa-cal-images", "twc-natasa-deploy", "twc-natasa-drift", "twc-natasa-heartbeat", "twc-natasa-restore-drill"]) {
      expect(spawnSync("bash", ["-n", join(SCRIPTS, s)]).status, s).toBe(0);
    }
  });
});

describe("twc-natasa-alert", { timeout: 30_000 }, () => {
  const appEnv = (lines: string) => {
    writeFileSync(join(dir, "app.env"), `CF_EMAIL_ACCOUNT_ID=acct123\n${lines}\n`);
    return { TWC_APP_ENV: join(dir, "app.env"), TWC_DB: join(dir, "twc.db") };
  };
  // Logs curl's stdin (its config) too, keeps each JSON payload, and answers like Cloudflare.
  const curlOk = () => `cat >> "$log"\nfor a in "$@"; do case $a in @*) cat "$(printf %s "$a" | cut -c2-)" >> "${dir}/payloads";; esac; done\necho '{"success":true}'`;
  // As root the script reads the admins through runuser: a pass-through stand-in, so these tests run as any user.
  beforeEach(() => fake("runuser", `shift 3\nexec "$@"`));
  const payloads = () => readFileSync(join(dir, "payloads"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

  it("emails each ADMIN_ALERT_TO address, with the token only on curl's stdin", () => {
    fake("curl", curlOk());
    const env = appEnv(`${TOKEN_NAME}="${TOKEN}"\nADMIN_ALERT_TO=one@example.com, two@example.com`);
    const r = run("twc-natasa-alert", ["Deploy failed:\nbun run test"], env, "Failing step: bun run test\n");
    expect(r.status, r.out).toBe(0);
    expect(r.out).not.toContain(TOKEN);
    const calls = log("curl");
    expect(calls.match(/^ARGS .*$/gm)?.join("\n")).not.toContain(TOKEN);
    expect(calls).toContain(`header = "Authorization: Bearer ${TOKEN}"`);
    expect(calls).toContain("/accounts/acct123/email/sending/send");
    const sent = payloads();
    expect(sent.map((m) => m.to)).toEqual([["one@example.com"], ["two@example.com"]]);
    expect(sent[0]).toMatchObject({ from: "info@thewomenscollective.club", subject: "[TWC] Deploy failed: bun run test", text: "Failing step: bun run test" });
  });

  it("falls back to the admin accounts, read through the WAL, and words --unit alerts itself", () => {
    fake("curl", curlOk());
    const env = appEnv(`${TOKEN_NAME}=${TOKEN}`);
    // Left open and uncheckpointed, like the running app: the admin is only in the WAL.
    const db = openDb(env.TWC_DB);
    db.exec("pragma wal_autocheckpoint = 0");
    db.exec(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('u1', 'Ada', 'ada@example.com', 1, '2026-01-01', '2026-01-01')`);
    db.exec(`insert into user_roles (user_id, role) values ('u1', 'admin')`);
    const r = run("twc-natasa-alert", ["--unit", "twc-natasa-backup.service"], env);
    db.close();
    expect(r.status, r.out).toBe(0);
    const [mail] = payloads();
    expect(mail.to).toEqual(["ada@example.com"]);
    expect(mail.subject).toMatch(/^\[TWC\] twc-natasa-backup\.service failed on /);
    expect(mail.text).toContain("journalctl -u twc-natasa-backup.service");
  });

  it("reads the admins as the app's user when run as root", () => {
    fake("curl", curlOk());
    fake("runuser", `[ "$1" = -u ] && [ "$3" = -- ] || exit 9\nshift 3\nexec "$@"`);
    rmSync(join(dir, "runuser.log"), { force: true });
    const env = appEnv(`${TOKEN_NAME}=${TOKEN}`);
    fixtureDb(env.TWC_DB);
    const r = run("twc-natasa-alert", ["x", "y"], { ...env, TWC_RUN_AS: "www-data" });
    expect(r.status, r.out).toBe(0);
    expect(log("runuser")).toContain(`ARGS -u www-data -- sqlite3 ${env.TWC_DB} `);
    expect(payloads()[0].to).toEqual(["ada@example.com"]);
  });

  it("fails without the email settings, or when Cloudflare refuses", () => {
    fake("curl", `cat > /dev/null\necho '{"success":false}'`);
    expect(run("twc-natasa-alert", ["x", "y"], appEnv("ADMIN_ALERT_TO=a@example.com")).status).toBe(1);
    expect(log("curl")).toBe("");
    const refused = run("twc-natasa-alert", ["x", "y"], appEnv(`${TOKEN_NAME}=${TOKEN}\nADMIN_ALERT_TO=a@example.com`));
    expect(refused.status).toBe(1);
    expect(refused.out).toContain("alert to a@example.com not sent");
  });
});

describe("twc-natasa-deploy", { timeout: 30_000 }, () => {
  const SHA = "0123456789abcdef0123456789abcdef01234567";
  const OLD = "fedcba9876543210fedcba9876543210fedcba98";
  const APP = "http://app.test";
  const CHECKS = "http://github.test/commits";
  /** The exit of a run that failed and has emailed about it, which the unit counts as a success (SuccessExitStatus=3). */
  const REPORTED = 3;
  /** The body of a fake that fails the first `times` calls whose arguments match `pattern`, then works. */
  const failsFirst = (pattern: string, times: number) =>
    ['case "$*" in', `  ${pattern})`, '    n=$(cat "$0.count" 2>/dev/null || echo 0); echo $((n + 1)) > "$0.count"', `    [ "$n" -lt ${times} ] && exit 1 ;;`, "esac", "exit 0"].join("\n");
  /** A fake git: the remote's sha, and `clone -q --no-hardlinks --no-checkout <repo> <dir>` leaves the release's files with a built asset. */
  const GIT = [
    'case "$*" in',
    `  *"show ${SHA}:.node-version") echo 22.23.3; exit 0 ;;`,
    `  *"show ${SHA}:package.json") echo '  "packageManager": "bun@1.3.4",'; exit 0 ;;`,
    `  *"show ${SHA}:eve/.node-version") echo 24.22.3; exit 0 ;;`,
    "esac",
    'case "$1 $2" in', `  "rev-parse "*) echo ${SHA} ;;`, '  "clone -q") mkdir -p "$6/dist/client/assets" "$6/scripts"; echo built > "$6/dist/client/assets/app-$(basename "$6").js" ;;', "esac", "exit 0"].join("\n");
  /** A site that works: health and the asset answer 200, /join is a page with a nonce and an asset, the post 204. */
  const SITE = ['case "$*" in', "  *api/contact*) printf 204 ;;", "  *-w*) printf 200 ;;", `  *) printf '<script nonce="n0" src="/assets/app-x.js"></script>' ;;`, "esac"].join("\n");
  // The script itself, with every path pointed into the test folder through its TWC_* settings and every command
  // that would change the machine faked: git, bun, node, flock, the alert, chgrp, chmod, systemctl, curl and sleep (and
  // getent, which says whether Eve's group exists). Its PATH is those fakes, then the system's tools (sed, date, ls, sqlite3, ln, mv, cp, find), which touch only
  // the test folder. This suite also runs as root on the server, in the deploy's own gate, so nothing here may reach
  // the real service.
  const FAKES = ["git", "bun", "node", "flock", "alert", "heartbeat", "chgrp", "chmod", "chown", "systemctl", "curl", "sleep", "getent", "id", "runuser"];
  /** A fake that answers `--version` with the server's version, the one the fake commit pins unless told otherwise. */
  const versioned = (version: string, body: string) => `[ "$1" = --version ] && { echo ${version}; exit 0; }\n${body}`;
  const deploy = ({ git = GIT, bun = "exit 0", node = "exit 0", curl = SITE, database = false, eveGroup = false, systemctl = "exit 0", node24 = "exit 0", buildUser = true, nodeVersion = "v22.23.3", bunVersion = "1.3.4", eveNodeVersion = "v24.22.3" } = {}) => {
    for (const d of ["repo", "state", "lock", "backups", "data", "releases"]) mkdirSync(join(dir, d), { recursive: true });
    for (const name of FAKES) fake(name);
    fake("git", git);
    fake("bun", versioned(bunVersion, bun));
    fake("systemctl", systemctl);
    // runuser -u <user> -- <command...>: runs the command, here as whoever runs the tests.
    fake("runuser", 'shift 3\nexec "$@"');
    fake("id", buildUser ? 'case "$1" in -nG) echo twc-build ;; *) echo 998 ;; esac' : "echo 'id: twc-build: no such user' >&2; exit 1");
    fake("node24", versioned(eveNodeVersion, node24));
    fake("node", versioned(nodeVersion, `printf 'COPY %s\\n' "$(ls "$3" 2>/dev/null)" >> "$log"; ${node}`));
    fake("curl", curl);
    fake("getent", eveGroup ? 'case "$1" in group) echo twc-eve:x:998: ;; passwd) echo twc-eve:x:998:998::/nonexistent:/usr/sbin/nologin ;; esac' : "exit 2");
    fake("alert", `printf 'SUBJECT %s\\n' "$1" >> "$log"; cat >> "$log"`);
    if (database) fixtureDb(join(dir, "data/twc.db"));
    const env = {
      TWC_PATH: `${join(dir, "bin")}:/usr/bin:/bin`,
      TWC_REPO: join(dir, "repo"),
      TWC_RELEASES: join(dir, "releases"),
      TWC_STATE_DIR: join(dir, "state"),
      TWC_DB: join(dir, "data/twc.db"),
      TWC_BACKUPS: join(dir, "backups"),
      TWC_LOCK_DIR: join(dir, "lock"),
      TWC_ALERT: join(dir, "bin/alert"),
      TWC_HEARTBEAT: join(dir, "bin/heartbeat"),
      TWC_APP_URL: APP,
      TWC_CHECKS: CHECKS,
      TWC_EVE_NODE: join(dir, "bin/node24"),
      TWC_EVE_SETTLE: "0",
      TWC_EVE_UNIT: join(dir, "twc-eve.service"),
      TWC_EVE_URL: "http://eve.test",
    };
    return () => run("twc-natasa-deploy", [], env);
  };
  const state = (name: string) => (existsSync(join(dir, "state", name)) ? readFileSync(join(dir, "state", name), "utf8").trim() : null);
  // The deploy asks node, bun and Eve's node for --version before it uses them; the tests read the rest.
  const calls = (name: string) => log(name).split("\n").filter(Boolean).map((line) => line.replace(/^ARGS /, "")).filter((line) => line !== "--version");
  const snapshots = () => readdirSync(join(dir, "backups")).filter((f) => f.startsWith("pre-deploy-")).sort();
  const releases = () => readdirSync(join(dir, "releases")).sort();
  const current = () => readlinkSync(join(dir, "releases/current"));
  const assets = (sha: string) => readdirSync(join(dir, "releases", sha, "dist/client/assets")).sort();
  /** A release already live: its own build, the file list the deploy keeps beside it, and (when `good`) its line in good-releases. */
  const live = (sha: string, own: string[], carried: Record<string, Date> = {}, { good = true } = {}) => {
    const folder = join(dir, "releases", sha, "dist/client/assets");
    mkdirSync(folder, { recursive: true });
    for (const f of own) writeFileSync(join(folder, f), "own");
    for (const [f, when] of Object.entries(carried)) {
      writeFileSync(join(folder, f), "carried");
      utimesSync(join(folder, f), when, when);
    }
    for (const f of own) utimesSync(join(folder, f), new Date(2026, 0, 1), new Date(2026, 0, 1));
    writeFileSync(join(dir, "releases", sha, "dist/client/.release-assets"), own.join("\n") + "\n");
    symlinkSync(join(dir, "releases", sha), join(dir, "releases/current"));
    if (good) appendFileSync(join(dir, "state/good-releases"), `${sha}\n`);
  };

  it("runs with every command that could change the machine faked", () => {
    const go = deploy();
    for (const name of FAKES) expect(existsSync(join(dir, "bin", name)), name).toBe(true);
    expect(go().status).toBe(0);
    // Every fixed place the script names (a path on the server, the app's address) is only the default of a
    // TWC_* setting, so the settings above replace all of them.
    const fixed = readFileSync(join(SCRIPTS, "twc-natasa-deploy"), "utf8")
      .split("\n")
      .filter((line) => !line.startsWith("#") && /(^|[\s"'=:-])\/(opt|var|run|usr|etc)\/|http:\/\//.test(line));
    expect(fixed.length).toBeGreaterThan(4);
    expect(fixed.filter((line) => !/\$\{TWC_[A-Z_]+:-/.test(line))).toEqual([]);
  });

  it("gives the checkout's eve/ to Eve's own group once it exists, and lets others through the checkout only", () => {
    for (const d of ["eve/.eve", "src", ".git"]) mkdirSync(join(dir, "repo", d), { recursive: true });
    writeFileSync(join(dir, "repo/package.json"), "{}");
    const go = deploy({ eveGroup: true });
    expect(go().status).toBe(0);
    expect(calls("getent")).toEqual(["group twc-eve"]);
    const repo = (p: string) => join(dir, "repo", p);
    expect(calls("chgrp").slice(0, 5)).toEqual([`-R www-data ${repo("package.json")}`, `-R www-data ${repo("src")}`, `-R www-data ${repo(".git")}`, `-R twc-eve ${repo("eve")}`, `www-data ${join(dir, "repo")}`]);
    expect(calls("chmod").slice(0, 5)).toEqual([`-R g+rX,o-rwx ${repo("package.json")}`, `-R g+rX,o-rwx ${repo("src")}`, `-R g+rX,o-rwx ${repo(".git")}`, `-R g+rX,o-rwx ${repo("eve")}`, `751 ${join(dir, "repo")}`]);
    // Nothing takes eve/ or the checkout itself back to www-data's group or closes the checkout to others.
    expect(calls("chgrp")).not.toContain(`-R www-data ${join(dir, "repo")}`);
    expect(calls("chmod")).not.toContain(`-R g+rX,o-rwx ${join(dir, "repo")}`);
  });

  describe("Eve with the release", () => {
    const TREE = "1111111111111111111111111111111111111111";
    const OLD_TREE = "2222222222222222222222222222222222222222";
    const built = (tree: string) => {
      mkdirSync(join(dir, "state"), { recursive: true });
      writeFileSync(join(dir, "state/eve-built-tree"), `${tree}\n`);
    };
    /** The deploy's git, which also names the commit's eve/ tree; Eve's unit installed and enabled unless told otherwise. */
    const eveDeploy = ({ unit = true, enabled = true, node24 = "exit 0", active = true, answers = true, eveGroup = false, eveNodeVersion = "v24.22.3", evePin = true } = {}) => {
      mkdirSync(join(dir, "repo/eve"), { recursive: true });
      if (unit) writeFileSync(join(dir, "twc-eve.service"), "[Service]\n");
      return deploy({
        git: ['case "$*" in', `  *"rev-parse ${SHA}:eve") echo ${TREE}; exit 0 ;;`, ...(evePin ? [] : [`  *"show ${SHA}:eve/.node-version") exit 128 ;;`]), "esac", GIT].join("\n"),
        systemctl: ['case "$*" in', `  *is-enabled*) ${enabled ? "exit 0" : "exit 1"} ;;`, `  *is-active*) ${active ? "exit 0" : "exit 3"} ;;`, "esac"].join("\n"),
        curl: answers ? SITE : ['case "$*" in', "  *eve.test*) printf 000; exit 7 ;;", "esac", SITE].join("\n"),
        node24,
        eveGroup,
        eveNodeVersion,
      });
    };

    it("rebuilds eve/ in the checkout and restarts Eve after the app's smoke when the commit changed it", () => {
      built(OLD_TREE);
      const r = eveDeploy()();
      expect(r.status, r.out).toBe(0);
      expect(r.out).toContain(`deployed ${SHA}`);
      expect(r.out).toContain("Eve rebuilt and restarted");
      expect(calls("bun")).toEqual(["install --frozen-lockfile --backend=copyfile", "run typecheck", "run lint", "run test", "run build", "install --frozen-lockfile --backend=copyfile"]);
      expect(calls("node24")).toEqual(["node_modules/.bin/eve build"]);
      expect(calls("systemctl")).toEqual(["restart twc-natasa.service", "is-enabled --quiet twc-eve.service", "restart twc-eve.service", "is-active --quiet twc-eve.service"]);
      expect(calls("curl").filter((c) => c.includes("eve.test"))).toEqual(["--max-time 2 -s -o /dev/null -w %{http_code} http://eve.test/"]);
      expect(state("eve-built-tree")).toBe(TREE);
      expect(calls("chgrp")).toContain(`-R www-data ${join(dir, "repo/eve")}`);
      // No Eve user yet: nothing is chowned.
      expect(calls("chown").filter((c) => c.includes("repo/eve"))).toEqual([]);
    });

    it("gives eve/.eve back to Eve's own user after the rebuild, which ran as root", () => {
      built(OLD_TREE);
      const r = eveDeploy({ eveGroup: true })();
      expect(r.status, r.out).toBe(0);
      expect(r.out).toContain("Eve rebuilt and restarted");
      const eve = join(dir, "repo/eve");
      expect(calls("chgrp")).toContain(`-R twc-eve ${eve}`);
      expect(calls("chown").filter((c) => c.includes("repo/eve"))).toEqual([`-R twc-eve:twc-eve ${eve}/.eve`]);
      // Before the restart, so Eve starts able to write its own folder.
      const sys = calls("systemctl");
      expect(sys.indexOf("restart twc-eve.service")).toBeGreaterThan(-1);
      const order = readFileSync(join(SCRIPTS, "twc-natasa-deploy"), "utf8");
      expect(order.indexOf('eve_step="eve/ permissions" && eve_readable')).toBeLessThan(order.indexOf('eve_step="restart twc-eve.service"'));
    });

    it("rebuilds once on the first deploy, with no tree recorded yet", () => {
      const r = eveDeploy()();
      expect(r.status, r.out).toBe(0);
      expect(r.out).toContain("Eve rebuilt and restarted");
      expect(state("eve-built-tree")).toBe(TREE);
    });

    it("leaves Eve running when the commit leaves eve/ as it was built", () => {
      built(TREE);
      const r = eveDeploy()();
      expect(r.status, r.out).toBe(0);
      expect(r.out).toContain("eve/ unchanged: Eve left running");
      expect(calls("node24")).toEqual([]);
      expect(calls("systemctl")).not.toContain("restart twc-eve.service");
      expect(calls("bun")).toEqual(["install --frozen-lockfile --backend=copyfile", "run typecheck", "run lint", "run test", "run build"]);
    });

    it("refuses to build Eve with a node other than eve/.node-version's, and keeps the app's deploy", () => {
      built(OLD_TREE);
      const r = eveDeploy({ eveNodeVersion: "v24.22.2" })();
      expect(r.status, r.out).toBe(0);
      expect(r.out).toContain(`deployed ${SHA}`);
      expect(r.out).toContain("Eve's node: v24.22.2 (pinned v24.22.3)");
      expect(log("alert")).toContain("SUBJECT Eve not updated with 0123456: Eve's node v24.22.2, not eve/.node-version's v24.22.3 failed");
      expect(calls("node24")).toEqual([]);
      expect(calls("bun")).toEqual(["install --frozen-lockfile --backend=copyfile", "run typecheck", "run lint", "run test", "run build"]);
      expect(calls("systemctl")).not.toContain("restart twc-eve.service");
      expect(state("eve-built-tree")).toBeNull();
    });

    it("rebuilds Eve from a commit without eve/.node-version with the node the server has, and says so", () => {
      built(OLD_TREE);
      const r = eveDeploy({ evePin: false, eveNodeVersion: "v24.99.0" })();
      expect(r.status, r.out).toBe(0);
      expect(r.out).toContain("Eve's node: v24.99.0 (pinned nothing)");
      expect(r.out).toContain("Eve rebuilt and restarted");
      expect(log("alert")).toBe("");
    });

    it("leaves a server without Eve's unit, or with Eve turned off, alone", () => {
      for (const [options, scratch] of [[{ unit: false }, "a"], [{ enabled: false }, "b"]] as const) {
        rmSync(join(dir, "state"), { recursive: true, force: true });
        rmSync(join(dir, "systemctl.log"), { force: true });
        rmSync(join(dir, "node24.log"), { force: true });
        rmSync(join(dir, "releases"), { recursive: true, force: true });
        rmSync(join(dir, "twc-eve.service"), { force: true });
        const r = eveDeploy(options)();
        expect(r.status, `${scratch}: ${r.out}`).toBe(0);
        expect(calls("node24")).toEqual([]);
        expect(calls("systemctl")).not.toContain("restart twc-eve.service");
        expect(state("eve-built-tree")).toBeNull();
      }
    });

    it("emails when Eve's build fails, keeps the app's deploy, restarts nothing and forgets the built tree", () => {
      built(OLD_TREE);
      const r = eveDeploy({ node24: "exit 1" })();
      expect(r.status, r.out).toBe(0);
      expect(state("deployed-sha")).toBe(SHA);
      expect(state("failed-sha")).toBeNull();
      expect(calls("systemctl")).not.toContain("restart twc-eve.service");
      // Its files may be half new: the next commit rebuilds, even one back on the old tree.
      expect(state("eve-built-tree")).toBeNull();
      expect(log("alert")).toContain("SUBJECT Eve not updated with 0123456: eve build failed");
      expect(log("alert")).toContain("the site runs it");
    });

    it("emails when Eve doesn't answer after the restart, or doesn't stay up", () => {
      const silent = eveDeploy({ answers: false })();
      expect(silent.status, silent.out).toBe(0);
      expect(calls("systemctl")).toContain("restart twc-eve.service");
      expect(state("eve-built-tree")).toBeNull();
      expect(log("alert")).toContain("SUBJECT Eve not updated with 0123456: Eve answering on http://eve.test failed");

      rmSync(join(dir, "state/deployed-sha"));
      rmSync(join(dir, "releases"), { recursive: true, force: true });
      const down = eveDeploy({ active: false })();
      expect(down.status, down.out).toBe(0);
      expect(log("alert")).toContain("SUBJECT Eve not updated with 0123456: twc-eve.service staying up failed");
    });
  });

  it("runs Eve as its own user, outside the app's group, with app.env and the data folder hidden from it", () => {
    const unit = readFileSync(resolve("deploy/eve/twc-eve.service"), "utf8");
    const keys = (name: string) => [...unit.matchAll(new RegExp(`^${name}=(.*)$`, "gm"))].map((m) => m[1]);
    expect(keys("User")).toEqual(["twc-eve"]);
    expect(keys("Group")).toEqual(["twc-eve"]);
    expect(keys("SupplementaryGroups")).toEqual([]);
    expect(unit).not.toMatch(/www-data/);
    expect(keys("EnvironmentFile")).toEqual(["/etc/twc-natasa/eve.env"]);
    expect(keys("InaccessiblePaths").join(" ").split(" ")).toEqual(expect.arrayContaining(["-/etc/twc-natasa/app.env", "-/var/lib/twc-natasa"]));
    expect(keys("WorkingDirectory")).toEqual(["/opt/twc-natasa/eve"]);
  });

  it("installs Eve's packages as copies, never links into the cache the app's installs share", () => {
    // A linked file is one inode with the app's copy of that package: the deploy's chgrp of eve/ to twc-eve would take
    // it from www-data too, or the other way round.
    const readme = readFileSync(resolve("README.md"), "utf8");
    const eve = readme.slice(readme.indexOf("### Eve (admin assistant)"), readme.indexOf("### Backup"));
    const installs = eve.split("\n").filter((line) => line.includes("bun install"));
    expect(installs.length).toBeGreaterThan(1);
    for (const line of installs) expect(line).toContain("bun install --frozen-lockfile --backend=copyfile");
  });

  it("deploys a release: the gate in its own folder, a snapshot, the rehearsal, the switch, one restart, the smoke", () => {
    const go = deploy({ database: true });
    const r = go();
    expect(r.out).toContain(`deployed ${SHA}`);
    expect(r.status).toBe(0);
    expect(calls("git")).toContain("merge --ff-only origin/main");
    expect(calls("git")).toContain(`clone -q --no-hardlinks --no-checkout ${join(dir, "repo")} ${join(dir, "releases", SHA)}`);
    expect(calls("git")).toContain(`-C ${join(dir, "releases", SHA)} checkout -q --detach ${SHA}`);
    expect(calls("bun")).toEqual(["install --frozen-lockfile --backend=copyfile", "run typecheck", "run lint", "run test", "run build"]);
    expect(releases()).toEqual([SHA, "current"]);
    expect(current()).toBe(join(dir, "releases", SHA));
    expect(readFileSync(join(dir, "releases", SHA, "dist/client/.release-assets"), "utf8")).toBe(`app-${SHA}.js\n`);
    expect(calls("chgrp")).toEqual([`-R www-data ${join(dir, "repo")}`, `www-data ${join(dir, "releases")}`, `-R www-data ${join(dir, "releases", SHA)}`]);
    expect(calls("chmod")).toEqual([`-R g+rX,o-rwx ${join(dir, "repo")}`, `751 ${join(dir, "releases")}`, `-R g+rX,o-rwx ${join(dir, "releases", SHA)}`]);
    expect(snapshots()).toHaveLength(1);
    expect(snapshots()[0]).toMatch(/^pre-deploy-\d{8}T\d{6}Z-0123456\.db$/);
    // The rehearsal ran this release's script on a copy of the snapshot, which is gone afterwards.
    const copy = join(dir, "state/rehearsal/rehearsal.db");
    const script = join(dir, "releases", SHA, "scripts/migrate-rehearsal.ts");
    expect(calls("node")).toEqual([`--experimental-strip-types ${script} ${copy}`, `COPY ${copy}`]);
    // As the app's own user, never root: the release's code was the build user's to change, so root never runs it.
    expect(calls("runuser").filter((c) => c.includes(" node "))).toEqual([expect.stringMatching(new RegExp(`^-u www-data -- env -i PATH=\\S+ node --experimental-strip-types ${script} ${copy}$`))]);
    expect(calls("chown")).toContain(`-R www-data:www-data ${join(dir, "state/rehearsal")}`);
    expect(readdirSync(join(dir, "state")).filter((f) => f.startsWith("rehearsal"))).toEqual([]);
    expect(calls("systemctl")).toEqual(["restart twc-natasa.service"]);
    expect(calls("curl")).toEqual([
      `--max-time 10 -sf ${CHECKS}/${SHA}/status`,
      `--max-time 2 -s -o /dev/null -w %{http_code} ${APP}/healthz`,
      `--max-time 10 -sf ${APP}/join`,
      `--max-time 10 -s -o /dev/null -w %{http_code} ${APP}/assets/app-x.js`,
      `--max-time 10 -s -o /dev/null -w %{http_code} -X POST -H content-type: application/json -H sec-fetch-site: same-origin -H cf-connecting-ip: 127.0.0.1 --data {"honeypot":"deploy-smoke"} ${APP}/api/contact`,
    ]);
    expect(state("deployed-sha")).toBe(SHA);
    expect(state("failed-sha")).toBeNull();
    expect(log("alert")).toBe("");
    expect(log("sleep")).toBe("");
    expect(go().out).toContain(`already deployed ${SHA}`);
    expect(calls("systemctl")).toHaveLength(1);
  });

  describe("a commit GitHub holds a twc-check for", () => {
    const INSTALL = "install --frozen-lockfile --backend=copyfile";
    const WHOLE = [INSTALL, "run typecheck", "run lint", "run test", "run build"];
    /** GitHub's combined status for the commit, in front of a site that works. */
    const github = (answer: string) => ['case "$*" in', `  *github.test*) ${answer} ;;`, "esac", SITE].join("\n");
    const status = (state: string, { sha = SHA, context = "twc-check" } = {}) =>
      `printf '%s' '${JSON.stringify({ state, sha, statuses: [{ context: "other", state: "success" }, { context, state }] })}'; exit 0`;

    it("installs, builds, rehearses and smokes it, without typecheck, lint or tests", () => {
      const r = deploy({ curl: github(status("success")), database: true })();
      expect(r.status).toBe(0);
      expect(r.out).toContain(`twc-check passed on ${SHA}: typecheck, lint and tests skipped`);
      expect(calls("bun")).toEqual([INSTALL, "run build"]);
      expect(calls("node")).toHaveLength(2);
      expect(calls("curl").filter((c) => c.includes(APP))).toHaveLength(4);
      expect(state("deployed-sha")).toBe(SHA);
    });

    it.each([
      ["a failed check", status("failure")],
      ["a check still running", status("pending")],
      ["another check's pass", status("success", { context: "twc-check-2" })],
      ["a pass of another commit", status("success", { sha: OLD })],
      ["no status at all", `printf '{"sha":"${SHA}","state":"pending","statuses":[]}'; exit 0`],
      ["an answer that is no JSON", "printf '<html>success</html>'; exit 0"],
      ["an empty answer", "exit 0"],
      ["no answer", "exit 28"],
    ])("runs the whole gate on %s", (_, answer) => {
      const r = deploy({ curl: github(answer) })();
      expect(r.status).toBe(0);
      expect(r.out).toContain(`no passing twc-check on ${SHA}: running the whole gate`);
      expect(calls("bun")).toEqual(WHOLE);
      expect(log("alert")).toBe("");
    });
  });

  it("runs the gate as the build user, with only its own environment, and hands the release back to root after", () => {
    const go = deploy();
    expect(go().status).toBe(0);
    const release = join(dir, "releases", SHA);
    const gate = calls("runuser");
    expect(gate).toHaveLength(5);
    for (const call of gate) expect(call).toMatch(new RegExp(`^-u twc-build -- env -i PATH=\\S+ HOME=/var/lib/twc-natasa-build XDG_CACHE_HOME=/var/lib/twc-natasa-build/\\.cache bun `));
    expect(gate.map((c) => c.replace(/^.* bun /, ""))).toEqual(["install --frozen-lockfile --backend=copyfile", "run typecheck", "run lint", "run test", "run build"]);
    // The build user owns the release only while the gate runs; root has it back before the asset list and the group.
    expect(calls("chown")).toEqual([`-R twc-build:twc-build ${release}`, `-R root:root ${release}`]);
    const order = readFileSync(join(SCRIPTS, "twc-natasa-deploy"), "utf8");
    expect(order.indexOf(`chown -R root:root "$release"`)).toBeGreaterThan(order.indexOf("twice as_builder bun run build"));
    expect(order.indexOf(`chown -R root:root "$release"`)).toBeLessThan(order.indexOf(`readable "$release"\n`));
    // Nothing of the gate runs as root.
    expect(calls("bun")).toHaveLength(5);
  });

  it("lets the build user reach its own release by name, without listing the others", () => {
    expect(deploy()().status).toBe(0);
    expect(calls("chmod")).toContain(`751 ${join(dir, "releases")}`);
  });

  for (const [what, make] of [
    ["a symbolic link outside node_modules", `ln -s ${"${TWC_OUTSIDE}"} dist/client/assets/escape`],
    ["a hard link to a file outside it", `ln ${"${TWC_OUTSIDE}"}/secret dist/client/assets/secret.js`],
    ["a hard link to a file outside it, beside one inside", `ln ${"${TWC_OUTSIDE}"}/secret dist/client/assets/a.js && ln dist/client/assets/a.js dist/client/assets/b.js`],
  ]) {
    it(`refuses a release the gate left holding ${what}, before root writes into it`, () => {
      const outside = join(dir, "outside");
      mkdirSync(outside, { recursive: true });
      writeFileSync(join(outside, "secret"), "x");
      const bun = `case "$*" in "run build") ${make.replace("${TWC_OUTSIDE}", outside)} ;; esac`;
      const r = deploy({ bun })();
      expect(r.status, r.out).toBe(REPORTED);
      expect(log("alert")).toContain("SUBJECT Deploy of 0123456 failed: the gate left a link in the release");
      expect(readdirSync(outside)).toEqual(["secret"]);
      expect(releases()).toEqual([]);
      // Root took the tree back and then touched nothing in it: no asset list, no group, no modes.
      const release = join(dir, "releases", SHA);
      expect(calls("chown")).toEqual([`-R twc-build:twc-build ${release}`, `-R root:root ${release}`]);
      expect(calls("chgrp").some((c) => c.includes("releases/"))).toBe(false);
      expect(calls("chmod").some((c) => c.includes("releases/"))).toBe(false);
      expect(calls("systemctl")).toEqual([]);
    });
  }

  it("refuses a release the gate left holding a file whose name has a newline, which would miscount its links", () => {
    const r = deploy({ bun: `case "$*" in "run build") touch "$(printf 'dist/client/assets/a\\nb')" ;; esac` })();
    expect(r.status, r.out).toBe(REPORTED);
    expect(log("alert")).toContain("SUBJECT Deploy of 0123456 failed: the gate left a link in the release");
    expect(releases()).toEqual([]);
  });

  it("writes the asset list as a new file, never through a name the gate linked to another file of the release", () => {
    const r = deploy({ bun: `case "$*" in "run build") ln "dist/client/assets/app-${SHA}.js" dist/client/.release-assets ;; esac` })();
    expect(r.status, r.out).toBe(0);
    expect(readFileSync(join(dir, "releases", SHA, `dist/client/assets/app-${SHA}.js`), "utf8")).toBe("built\n");
    expect(readFileSync(join(dir, "releases", SHA, "dist/client/.release-assets"), "utf8")).toBe(`app-${SHA}.js\n`);
  });

  it("keeps a release whose hard links all lie inside it, as esbuild's install leaves its binary", () => {
    // esbuild's install.js links bin/esbuild to the platform package's binary (seen on the server with drizzle-kit's copy).
    const pair = ["mkdir -p node_modules/esbuild/bin node_modules/@esbuild/linux-x64/bin", "echo binary > node_modules/@esbuild/linux-x64/bin/esbuild", "ln node_modules/@esbuild/linux-x64/bin/esbuild node_modules/esbuild/bin/esbuild"].join(" && ");
    const r = deploy({ bun: `case "$*" in install*) ${pair} ;; esac` })();
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain(`deployed ${SHA}`);
    expect(log("alert")).toBe("");
  });

  it("refuses a build user that is in a group of the app's, before cloning anything", () => {
    const go = deploy();
    fake("id", 'case "$1" in -nG) echo twc-build www-data ;; *) echo 998 ;; esac');
    const r = go();
    expect(r.status).toBe(REPORTED);
    expect(log("alert")).toContain('SUBJECT Deploy of 0123456 failed: the build user twc-build (README "The build user")');
    expect(calls("git").some((c) => c.startsWith("clone"))).toBe(false);
    expect(calls("bun")).toEqual([]);
  });

  for (const [what, options, subject] of [
    ["node", { nodeVersion: "v22.23.4" }, "node v22.23.4, but the commit pins v22.23.3 (.node-version)"],
    ["bun", { bunVersion: "1.4.5" }, "bun 1.4.5, but the commit pins 1.3.4 (package.json packageManager)"],
  ] as const) {
    it(`refuses a server whose ${what} is not the one the commit pins, before cloning anything`, () => {
      const r = deploy(options)();
      expect(r.status).toBe(REPORTED);
      expect(r.out).toContain("toolchain: node ");
      expect(log("alert")).toContain(`SUBJECT Deploy of 0123456 failed: ${subject}`);
      expect(calls("git").some((c) => c.startsWith("clone"))).toBe(false);
      expect(calls("bun")).toEqual([]);
      expect(calls("systemctl")).toEqual([]);
    });
  }

  it("builds a commit without pins (a revert of them) with what the server has, and says so", () => {
    const r = deploy({ git: ['case "$*" in', '  *" show "*) exit 128 ;;', "esac", GIT].join("\n"), nodeVersion: "v22.99.0" })();
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("toolchain: node v22.99.0 (pinned nothing), bun 1.3.4 (pinned nothing)");
    expect(r.out).toContain(`deployed ${SHA}`);
  });

  it("reads a packageManager whose value starts on the next line, and refuses a bun that differs from it", () => {
    const multiline = ['case "$*" in', `  *"show ${SHA}:package.json") printf '{\\n  "packageManager":\\n    "bun@1.3.4"\\n}\\n'; exit 0 ;;`, "esac", GIT].join("\n");
    const r = deploy({ git: multiline, bunVersion: "1.4.5" })();
    expect(r.status).toBe(REPORTED);
    expect(log("alert")).toContain("SUBJECT Deploy of 0123456 failed: bun 1.4.5, but the commit pins 1.3.4 (package.json packageManager)");
    expect(calls("bun")).toEqual([]);
  });

  it("refuses a packageManager it can't read, or one that isn't bun, as a pin that differs", () => {
    for (const value of ['["bun@1.3.4"]', '"npm@10.0.0"']) {
      rmSync(join(dir, "alert.log"), { force: true });
      rmSync(join(dir, "state"), { recursive: true, force: true });
      const git = ['case "$*" in', `  *"show ${SHA}:package.json") echo '{ "packageManager": ${value} }'; exit 0 ;;`, "esac", GIT].join("\n");
      const r = deploy({ git })();
      expect(r.status, value).toBe(REPORTED);
      expect(log("alert"), value).toContain("SUBJECT Deploy of 0123456 failed: bun 1.3.4, but the commit pins ");
    }
  });

  it("prints the toolchain it builds with, the one the commit pins", () => {
    const r = deploy()();
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("toolchain: node v22.23.3 (pinned v22.23.3), bun 1.3.4 (pinned 1.3.4)");
  });

  it("refuses to build without the build user, before cloning anything", () => {
    const r = deploy({ buildUser: false })();
    expect(r.status).toBe(REPORTED);
    expect(log("alert")).toContain('SUBJECT Deploy of 0123456 failed: the build user twc-build (README "The build user")');
    expect(calls("git").some((c) => c.startsWith("clone"))).toBe(false);
    expect(calls("bun")).toEqual([]);
  });

  it("deploys without a snapshot or a rehearsal when there is no database yet", () => {
    expect(deploy()().status).toBe(0);
    expect(snapshots()).toEqual([]);
    expect(calls("node")).toEqual([]);
    expect(state("deployed-sha")).toBe(SHA);
  });

  it("keeps the newest 20 snapshots", () => {
    const go = deploy({ database: true });
    for (let i = 0; i < 22; i++) {
      const old = join(dir, "backups", `pre-deploy-202601${String(i + 1).padStart(2, "0")}T000000Z-aaaaaaa.db`);
      writeFileSync(old, "old");
      utimesSync(old, new Date(2026, 0, i + 1), new Date(2026, 0, i + 1));
    }
    expect(go().status).toBe(0);
    expect(snapshots()).toHaveLength(20);
    expect(snapshots().some((f) => f.endsWith("-0123456.db"))).toBe(true);
    expect(snapshots()).not.toContain("pre-deploy-20260101T000000Z-aaaaaaa.db");
    expect(snapshots()).toContain("pre-deploy-20260122T000000Z-aaaaaaa.db");
  });

  it("stops before the switch when the migrations fail on the copy: the site and the link are untouched", () => {
    const go = deploy({ database: true, node: "echo 'migration 0028_x.sql failed: no such table' >&2; exit 1" });
    live(OLD, ["app-old.js"]);
    const r = go();
    expect(r.status).toBe(REPORTED);
    expect(r.out).toContain("migration 0028_x.sql failed");
    expect(current()).toBe(join(dir, "releases", OLD));
    expect(log("systemctl")).toBe("");
    expect(calls("curl").filter((c) => c.includes(APP))).toEqual([]);
    // Neither the copy of the live database nor the release that will never run is kept.
    expect(readdirSync(join(dir, "state")).filter((f) => f.startsWith("rehearsal"))).toEqual([]);
    expect(releases()).toEqual(["current", OLD]);
    const mail = log("alert");
    expect(mail).toContain("SUBJECT Deploy of 0123456 failed: migration rehearsal on a copy of the database");
    expect(mail).toContain("The running site was not touched");
    expect(state("failed-sha")).toBe(SHA);
  });

  it("carries the previous release's own assets and its recent carried ones, never an old one or over a new file", () => {
    const go = deploy();
    const now = new Date();
    live(OLD, ["app-old.js", `app-${SHA}.js`], { "app-recent.js": new Date(now.getTime() - 3_600_000), "app-stale.js": new Date(now.getTime() - 3 * 86_400_000) });
    expect(go().status).toBe(0);
    expect(assets(SHA)).toEqual([`app-${SHA}.js`, "app-old.js", "app-recent.js"]);
    expect(readFileSync(join(dir, "releases", SHA, `dist/client/assets/app-${SHA}.js`), "utf8")).toBe("built\n");
    expect(readFileSync(join(dir, "releases", SHA, "dist/client/.release-assets"), "utf8")).toBe(`app-${SHA}.js\n`);
    expect(calls("chgrp")).toContain(`-R www-data ${join(dir, "releases", SHA, "dist/client/assets")}`);
  });

  it("keeps only the new release and the one before it", () => {
    const go = deploy();
    mkdirSync(join(dir, "releases/1111111111111111111111111111111111111111"), { recursive: true });
    live(OLD, ["app-old.js"]);
    expect(go().status).toBe(0);
    expect(releases()).toEqual([SHA, "current", OLD]);
  });

  it("waits for the health check: a site that answers on the fourth try is deployed", () => {
    const go = deploy({ curl: ['case "$*" in', '  *healthz*) n=$(cat "$0.count" 2>/dev/null || echo 0); echo $((n + 1)) > "$0.count"; [ "$n" -lt 3 ] && { printf 000; exit 7; }; printf 200; exit 0 ;;', "esac", SITE].join("\n") });
    expect(go().status).toBe(0);
    expect(calls("curl").filter((c) => c.includes("healthz"))).toHaveLength(4);
    expect(calls("sleep")).toEqual(["1", "1", "1"]);
    expect(state("deployed-sha")).toBe(SHA);
    expect(log("alert")).toBe("");
  });

  it.each([
    ["the health check", "*healthz*) printf 503 ;;", "GET /healthz did not answer 200 within 30 s"],
    ["a page without its nonce", "*-sf*) printf '<script src=\"/assets/app-x.js\"></script>' ;;", "GET /join has no nonce"],
    ["the page's asset", "*assets*) printf 404 ;;", "GET /assets/app-x.js did not answer 200"],
    ["the post", "*api/contact*) printf 403 ;;", "POST /api/contact did not answer 204"],
  ])("a failed smoke (%s) switches back to the previous release, restarts it and says so", (_, broken, reason) => {
    // Broken only while the new release is linked: the previous one answers.
    const go = deploy({ curl: [`if readlink ${join(dir, "releases/current")} | grep -q ${SHA}; then case "$*" in ${broken.replace(/ ;;$/, "; exit 0 ;;")} esac; fi`, SITE].join("\n") });
    live(OLD, ["app-old.js"]);
    const r = go();
    expect(r.status).toBe(REPORTED);
    expect(r.out).toContain(`deploy of ${SHA} FAILED at: smoke (${reason})`);
    expect(current()).toBe(join(dir, "releases", OLD));
    // The start limit a crash loop may have used up is reset before the previous release starts.
    expect(calls("systemctl")).toEqual(["restart twc-natasa.service", "--no-pager --full status twc-natasa.service", "reset-failed twc-natasa.service", "restart twc-natasa.service"]);
    // The release that ran stays until the next good deploy, so it can still be started by hand.
    expect(releases()).toEqual([SHA, "current", OLD]);
    expect(state("deployed-sha")).toBeNull();
    expect(state("failed-sha")).toBe(SHA);
    const mail = log("alert");
    expect(mail.match(/^SUBJECT/gm)).toHaveLength(1);
    expect(mail).toContain(`SUBJECT Deploy of 0123456 failed: smoke (${reason})`);
    expect(mail).toContain(`The site was switched back to the last release that passed its smoke, ${OLD}, and restarted; it\nanswers again.`);
    expect(mail).not.toContain("may be down");
    expect(go().out).toContain(`skipping failed ${SHA}`);
  });

  it("with no previous release, or one that fails too, the email says the site may be down", () => {
    let go = deploy({ curl: "printf 503" });
    let r = go();
    expect(r.status).toBe(REPORTED);
    expect(calls("curl").filter((c) => c.includes("healthz"))).toHaveLength(30);
    expect(log("alert")).toContain("could not be brought back on an earlier release, so the\nsite may be down");
    expect(current()).toBe(join(dir, "releases", SHA));
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir);
    go = deploy({ curl: "printf 503" });
    live(OLD, ["app-old.js"]);
    r = go();
    expect(r.status).toBe(REPORTED);
    expect(r.out).toContain("the previous release failed its smoke too");
    expect(current()).toBe(join(dir, "releases", OLD));
    expect(log("alert")).toContain("site may be down");
  });

  it("never rebuilds the linked release: restarts and smokes it, and records it only when it passes", () => {
    let go = deploy({ curl: "printf 503" });
    live(SHA, ["app-live.js"], {}, { good: false });
    // Already linked with no deployed-sha record, and its smoke still fails: not recorded.
    let r = go();
    expect(r.status).toBe(REPORTED);
    expect(r.out).toContain(`${SHA} is already the current release`);
    expect(assets(SHA)).toEqual(["app-live.js"]);
    expect(log("bun")).toBe("");
    expect(calls("systemctl")).toEqual(["reset-failed twc-natasa.service", "restart twc-natasa.service"]);
    expect(state("deployed-sha")).toBeNull();
    expect(log("alert")).toContain("may be down");
    expect(current()).toBe(join(dir, "releases", SHA));
    // Once it answers, it is recorded.
    writeFileSync(join(dir, "state/failed-sha"), "");
    go = deploy();
    r = go();
    expect(r.status).toBe(0);
    expect(state("deployed-sha")).toBe(SHA);
    expect(assets(SHA)).toEqual(["app-live.js"]);
  });

  it("switches an already-linked release that fails its smoke back to the last good release", () => {
    const go = deploy({ curl: [`if readlink ${join(dir, "releases/current")} | grep -q ${SHA}; then case "$*" in *healthz*) printf 503; exit 0 ;; esac; fi`, SITE].join("\n") });
    mkdirSync(join(dir, "releases", OLD), { recursive: true });
    writeFileSync(join(dir, "state/good-releases"), `${OLD}\n`);
    live(SHA, ["app-live.js"], {}, { good: false });
    const r = go();
    expect(r.status).toBe(REPORTED);
    expect(current()).toBe(join(dir, "releases", OLD));
    expect(log("alert")).toContain(`The site was switched back to the last release that passed its smoke, ${OLD}, and restarted; it\nanswers again.`);
    expect(releases()).toEqual([SHA, "current", OLD]);
    expect(calls("systemctl")).toEqual(["reset-failed twc-natasa.service", "restart twc-natasa.service", "reset-failed twc-natasa.service", "restart twc-natasa.service"]);
    expect(state("deployed-sha")).toBeNull();
    expect(state("failed-sha")).toBe(SHA);
  });

  it("switches back only to a release that passed its smoke, never to a newer one that failed", () => {
    const FAILED = "a".repeat(40);
    const go = deploy({ curl: [`if readlink ${join(dir, "releases/current")} | grep -q ${SHA}; then case "$*" in *healthz*) printf 503; exit 0 ;; esac; fi`, SITE].join("\n") });
    live(OLD, ["app-old.js"]);
    // A newer release kept after its own failed smoke, then this commit's release linked for a retry.
    mkdirSync(join(dir, "releases", FAILED), { recursive: true });
    mkdirSync(join(dir, "releases", SHA, "dist/client/assets"), { recursive: true });
    rmSync(join(dir, "releases/current"));
    symlinkSync(join(dir, "releases", SHA), join(dir, "releases/current"));
    expect(go().status).toBe(REPORTED);
    expect(current()).toBe(join(dir, "releases", OLD));
    expect(readFileSync(join(dir, "state/good-releases"), "utf8")).toBe(`${OLD}\n`);
  });

  it("records each release that passed, newest last, and frees a failed one's folder before the next build", () => {
    const FAILED = "b".repeat(40);
    const go = deploy();
    live(OLD, ["app-old.js"]);
    mkdirSync(join(dir, "releases", FAILED), { recursive: true });
    expect(go().status).toBe(0);
    expect(readFileSync(join(dir, "state/good-releases"), "utf8")).toBe(`${OLD}\n${SHA}\n`);
    expect(releases()).toEqual([SHA, "current", OLD]);
  });

  it("goes back to the release an admin switched to by hand, not the newer good one she left", () => {
    const NEWER = "c".repeat(40);
    const go = deploy({ curl: [`if readlink ${join(dir, "releases/current")} | grep -q ${SHA}; then case "$*" in *healthz*) printf 503; exit 0 ;; esac; fi`, SITE].join("\n") });
    live(OLD, ["app-old.js"]);
    mkdirSync(join(dir, "releases", NEWER), { recursive: true });
    appendFileSync(join(dir, "state/good-releases"), `${NEWER}\n`);
    expect(go().status).toBe(REPORTED);
    expect(current()).toBe(join(dir, "releases", OLD));
  });

  it("keeps the serving release and one good one besides it while it builds, even when the gate then fails", () => {
    const NEWER = "c".repeat(40);
    const go = deploy({ bun: '[ "$2" = test ] && exit 1; exit 0' });
    mkdirSync(join(dir, "releases", OLD), { recursive: true });
    writeFileSync(join(dir, "state/good-releases"), `${OLD}\n`);
    live(NEWER, ["app-new.js"]);
    expect(go().status).toBe(REPORTED);
    expect(releases()).toEqual([NEWER, "current", OLD]);
  });

  it("removes a release whose gate failed", () => {
    expect(deploy({ bun: '[ "$2" = test ] && exit 1; exit 0' })().status).toBe(REPORTED);
    expect(releases()).toEqual([]);
  });

  it("carries a shared asset without failing when the last one is already in the new build", () => {
    const go = deploy();
    live(OLD, [`app-${SHA}.js`]);
    expect(go().status).toBe(0);
    expect(assets(SHA)).toEqual([`app-${SHA}.js`]);
  });

  it.each([
    ["the install", "install*", ["install --frozen-lockfile --backend=copyfile", "install --frozen-lockfile --backend=copyfile", "run typecheck", "run lint", "run test", "run build"]],
    ["the build", "*build", ["install --frozen-lockfile --backend=copyfile", "run typecheck", "run lint", "run test", "run build", "run build"]],
  ])("tries %s once more after a pause, and deploys when the second try works", (_, pattern, steps) => {
    const r = deploy({ bun: failsFirst(pattern, 1) })();
    expect(r.out).toContain("failed; trying once more in 30s");
    expect(r.status).toBe(0);
    expect(calls("bun")).toEqual(steps);
    expect(calls("sleep")).toEqual(["30"]);
    expect(state("deployed-sha")).toBe(SHA);
    expect(state("failed-sha")).toBeNull();
    expect(log("alert")).toBe("");
  });

  it("marks the commit failed when the install fails twice, naming the step and both tries", () => {
    const go = deploy({ bun: failsFirst("install*", 2) });
    expect(go().status).toBe(REPORTED);
    expect(calls("bun")).toEqual(["install --frozen-lockfile --backend=copyfile", "install --frozen-lockfile --backend=copyfile"]);
    expect(log("alert")).toContain("SUBJECT Deploy of 0123456 failed: bun install --frozen-lockfile --backend=copyfile (tried twice)");
    expect(log("alert")).toContain("The running site was not touched");
    expect(log("systemctl")).toBe("");
    expect(state("failed-sha")).toBe(SHA);
    expect(go().out).toContain(`skipping failed ${SHA}`);
  });

  it("stops on a lint failure, as on any other gate step, before the tests (audit O-13b)", () => {
    expect(deploy({ bun: '[ "$2" = lint ] && exit 1; exit 0' })().status).toBe(REPORTED);
    expect(calls("bun")).toEqual(["install --frozen-lockfile --backend=copyfile", "run typecheck", "run lint"]);
    expect(log("alert")).toContain("SUBJECT Deploy of 0123456 failed: bun run lint\n");
  });

  it("does not run a failing typecheck or test a second time", () => {
    expect(deploy({ bun: '[ "$2" = typecheck ] && exit 1; exit 0' })().status).toBe(REPORTED);
    expect(calls("bun")).toEqual(["install --frozen-lockfile --backend=copyfile", "run typecheck"]);
    expect(log("alert")).toContain("SUBJECT Deploy of 0123456 failed: bun run typecheck\n");
    expect(log("sleep")).toBe("");
  });

  it("emails the commit and the failing step once, then skips that commit", () => {
    const go = deploy({ bun: '[ "$2" = test ] && exit 1; exit 0' });
    expect(go().status).toBe(REPORTED);
    const mail = log("alert");
    expect(mail).toContain("SUBJECT Deploy of 0123456 failed: bun run test");
    expect(mail).toContain(`https://github.com/teddyjubu/twc-natasa/commit/${SHA}`);
    expect(mail).toContain("The running site was not touched");
    expect(go().out).toContain(`skipping failed ${SHA}`);
    expect(log("alert").match(/^SUBJECT/gm)).toHaveLength(1);
    expect(log("systemctl")).toBe("");
  });

  it("exits 1, not REPORTED, when its failure email did not go out, so the unit's own alert follows (audit O-10)", () => {
    const go = deploy({ bun: '[ "$2" = test ] && exit 1; exit 0' });
    fake("alert", "exit 1");
    const r = go();
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("the failure email did not go out");
    expect(log("heartbeat")).toBe("");
  });

  it("never lets a command's own exit 3 pass for REPORTED when the email did not go out (audit O-10)", () => {
    const go = deploy({ bun: '[ "$2" = test ] && exit 3; exit 0' });
    fake("alert", "exit 1");
    const r = go();
    expect(r.status, r.out).toBe(1);
    expect(log("heartbeat")).toBe("");
  });

  it("counts a failure that exits 128 on its own, as git does, as reported, and one stopped by a signal as not (audit O-10)", () => {
    const r = deploy({ git: `[ "$1 $2" = "clone -q" ] && exit 128\n${GIT}` })();
    expect(r.status, r.out).toBe(REPORTED);
    expect(log("alert")).toContain("SUBJECT Deploy of 0123456 failed");
    expect(log("heartbeat")).toBe("ARGS deploy\n");
    const stopped = deploy({ git: `[ "$1" = fetch ] && kill -TERM $PPID\n${GIT}` })();
    expect(stopped.status, stopped.out).toBe(143);
    expect(log("heartbeat")).toBe("ARGS deploy\n");
  });

  it("pings the deploy's heartbeat after every run that ends on its own, failed and reported or not (audit O-10)", () => {
    const go = deploy({ bun: '[ "$2" = test ] && exit 1; exit 0' });
    expect(go().status).toBe(REPORTED);
    expect(go().status).toBe(0);
    expect(log("heartbeat")).toBe("ARGS deploy\nARGS deploy\n");
  });

  it("is watched by systemd for a run it could not report: OnFailure= to the alert unit, and exit 3 a success (audit O-10)", () => {
    const unit = readFileSync(join(SCRIPTS, "twc-natasa-deploy.service"), "utf8");
    expect(unit).toMatch(/^\[Unit\][^[]*^OnFailure=twc-natasa-alert@%n\.service$/m);
    expect(unit).toMatch(/^\[Service\][^[]*^SuccessExitStatus=3$/m);
    // Room for the lock wait and the whole gate, and under the heartbeat's hour of grace (README "Heartbeats").
    const minutes = Number(/^TimeoutStartSec=(\d+)min$/m.exec(unit)?.[1]);
    expect(minutes).toBeGreaterThanOrEqual(55);
    expect(minutes).toBeLessThan(60);
    expect(readFileSync(join(SCRIPTS, "twc-natasa-deploy"), "utf8")).toContain("readonly REPORTED=3");
  });

  it("emails once when git fetch keeps failing, and again only after it has worked", () => {
    let go = deploy({ git: '[ "$1" = fetch ] && exit 128; exit 0' });
    expect(go().status).toBe(REPORTED);
    expect(go().status).toBe(REPORTED);
    expect(log("alert").match(/^SUBJECT Deploys stopped: git fetch failed$/gm)).toHaveLength(1);
    go = deploy();
    writeFileSync(join(dir, "state/deployed-sha"), SHA);
    expect(go().out).toContain("already deployed");
    expect(existsSync(join(dir, "state/fetch-failed"))).toBe(false);
  });

  it("emails once while the checkout has local changes", () => {
    const go = deploy({ git: '[ "$1" = status ] && echo " M server.mjs"; exit 0' });
    expect(go().status).toBe(REPORTED);
    expect(go().status).toBe(REPORTED);
    expect(log("alert").match(/^SUBJECT Deploys stopped: .* has local changes$/gm)).toHaveLength(1);
  });

  it("keeps trying the fetch-failure email until one goes out", () => {
    const go = deploy({ git: '[ "$1" = fetch ] && exit 128; exit 0' });
    fake("alert", `printf 'SUBJECT %s\\n' "$1" >> "$log"; exit 1`);
    expect(go().out).toContain("the alert email did not go out");
    expect(existsSync(join(dir, "state/fetch-failed"))).toBe(false);
    go();
    expect(log("alert").match(/^SUBJECT/gm)).toHaveLength(2);
  });
});

describe("twc-natasa-heartbeat", { timeout: 30_000 }, () => {
  const SECRET = "https://uptime.example.test/api/v1/heartbeat/s3cr3t";
  const heartbeat = (job: string, file: string | null) => {
    const env = join(dir, "heartbeats.env");
    if (file !== null) writeFileSync(env, file);
    return run("twc-natasa-heartbeat", [job], { TWC_HEARTBEATS_ENV: env, TWC_PATH: `${join(dir, "bin")}:/usr/bin:/bin` });
  };

  it("pings the job's URL with it only on curl's stdin, never on a command line", () => {
    fake("curl", 'cat >> "$log"');
    const r = heartbeat("deploy", `BACKUP_HEARTBEAT_URL=https://other.example.test/x\nDEPLOY_HEARTBEAT_URL=${SECRET}\n`);
    expect(r.status, r.out).toBe(0);
    const [args, ...config] = log("curl").split("\n");
    expect(args).not.toContain("s3cr3t");
    expect(config.join("\n")).toContain(`url = "${SECRET}"`);
    expect(log("curl")).not.toContain("other.example.test");
  });

  it("pings nothing, and fails nothing, without the file, without the job's line, or with an empty one", () => {
    fake("curl");
    expect(heartbeat("deploy", null).status).toBe(0);
    expect(heartbeat("deploy", `BACKUP_HEARTBEAT_URL=${SECRET}\n`).status).toBe(0);
    expect(heartbeat("backup", "DEPLOY_HEARTBEAT_URL=\nBACKUP_HEARTBEAT_URL=\n").status).toBe(0);
    expect(log("curl")).toBe("");
  });

  it("never fails its job: a ping that doesn't go through, or a value that isn't a plain https URL, is only logged", () => {
    fake("curl", "cat >&2; exit 7");
    const failed = heartbeat("backup", `BACKUP_HEARTBEAT_URL=${SECRET}\n`);
    expect(failed.status).toBe(0);
    expect(failed.out).toContain("the backup ping did not go through (curl exit 7)");
    expect(failed.out).not.toContain("s3cr3t");
    rmSync(join(dir, "curl.log"));
    for (const bad of ["http://uptime.example.test/x", 'https://a.test/"x', "https://a.test/x y"]) {
      const r = heartbeat("deploy", `DEPLOY_HEARTBEAT_URL=${bad}\n`);
      expect(r.status, bad).toBe(0);
      expect(r.out, bad).toContain("not a plain https:// URL");
    }
    expect(log("curl")).toBe("");
  });

  it("refuses a job it doesn't know", () => {
    expect(heartbeat("restore", null).status).toBe(2);
  });
});

describe("twc-natasa-backup", { timeout: 30_000 }, () => {
  const setup = () => {
    const data = join(dir, "data"), backups = join(dir, "backups");
    mkdirSync(join(data, "uploads/covers"), { recursive: true });
    mkdirSync(join(data, "uploads/avatars"), { recursive: true });
    mkdirSync(backups);
    writeFileSync(join(data, "uploads/avatars/a.webp"), "a");
    writeFileSync(join(data, "uploads/covers/c.webp"), "c");
    mkdirSync(join(data, "roster"));
    writeFileSync(join(data, "roster/roster.json"), '{"members":[{"name":"Ada","file":"ada.webp"}]}');
    writeFileSync(join(data, "roster/ada.webp"), "r");
    mkdirSync(join(data, "demo-cache"));
    writeFileSync(join(data, "demo-cache/d.webp"), "d");
    fixtureDb(join(data, "twc.db"));
    writeFileSync(join(dir, "offsite.env"), "TWC_OFFSITE_BUCKET=bucket\n");
    writeFileSync(join(dir, "backup.key"), `${AGE_KEY}\n`);
    fakeAge();
    fake("heartbeat");
    fake("cal-images");
    fake("alert", 'cat >> "$log"');
    return { backups, env: { TWC_DATA_DIR: data, TWC_BACKUPS: backups, TWC_OFFSITE_ENV: join(dir, "offsite.env"), TWC_BACKUP_KEY: join(dir, "backup.key"), TWC_HEARTBEAT: join(dir, "bin/heartbeat"), TWC_DAY: today, TWC_CAL_IMAGES: join(dir, "bin/cal-images"), TWC_ALERT: join(dir, "bin/alert") } };
  };

  it("makes tonight's copies, then copies (never syncs) the last week off-site, encrypted", () => {
    fake("rclone");
    fakeDocker();
    const { backups, env } = setup();
    const r = run("twc-natasa-backup", [], env);
    expect(r.status, r.out).toBe(0);
    const db = join(backups, `nightly-${today}.db`), tgz = join(backups, `uploads-${today}.tgz`);
    expect(spawnSync("sqlite3", [db, 'select email from "user"'], { encoding: "utf8" }).stdout.trim()).toBe("ada@example.com");
    const listed = spawnSync("tar", ["-tzf", tgz], { encoding: "utf8" }).stdout;
    expect(listed).toContain("uploads/avatars/a.webp");
    expect(listed).not.toContain("covers");
    expect(listed).toContain("roster/roster.json");
    expect(listed).toContain("roster/ada.webp");
    expect(listed).not.toContain("demo-cache");
    expect(readFileSync(join(backups, `cal-${today}.dump`), "utf8")).toBe("PGDMP fixture");
    expect(log("docker")).toContain("ARGS exec cal-postgres pg_dump -U cal -d cal -Fc");
    const call = log("rclone");
    expect(call).toMatch(/^ARGS copy \S+backups twcr2:bucket\/nightly /);
    for (const flag of ["--immutable", "--checksum", "--s3-no-head", "--max-age 7d", "--include nightly-*.db.age", "--include uploads-*.tgz.age", "--include cal-*.dump.age"]) expect(call).toContain(flag);
    expect(call).not.toMatch(/sync|delete|move/);
    expect(call).toMatch(/^ARGS check \S+backups twcr2:bucket\/nightly .*--one-way/m);
    // Only the encrypted files leave the server: every include, in the copy and the check, names an .age file.
    const includes = [...call.matchAll(/--include (\S+)/g)].map((m) => m[1]);
    expect(includes).toHaveLength(6);
    for (const pattern of includes) expect(pattern).toMatch(/\.age$/);
    // Each encrypted file holds its plain file and carries its date.
    for (const file of [db, tgz, join(backups, `cal-${today}.dump`)]) {
      const sealed = readFileSync(`${file}.age`);
      expect(sealed.subarray(0, AGE_HEADER.length).toString()).toBe(AGE_HEADER);
      expect(sealed.subarray(AGE_HEADER.length + 1).equals(readFileSync(file))).toBe(true);
      expect(statSync(`${file}.age`).mtimeMs).toBe(statSync(file).mtimeMs);
    }
    expect(log("age").match(/^ARGS -e -r age1fixture /gm)).toHaveLength(3);

    // A rerun keeps tonight's files, plain and encrypted, as they are and only retries the copy.
    const before = statSync(db).mtimeMs;
    const sealed = statSync(`${db}.age`).ino;
    expect(run("twc-natasa-backup", [], env).status).toBe(0);
    expect(statSync(db).mtimeMs).toBe(before);
    expect(statSync(`${db}.age`).ino).toBe(sealed);
    expect(log("age").match(/^ARGS -e/gm)).toHaveLength(3);
    expect(log("rclone").match(/^ARGS copy/gm)).toHaveLength(2);
  });

  it("names tonight's files by the day the suite pinned, even when the clock has passed midnight UTC", () => {
    fake("rclone");
    fakeDocker();
    fake("date", "echo 20991231");
    const { backups, env } = setup();
    const r = run("twc-natasa-backup", [], env);
    expect(r.status, r.out).toBe(0);
    expect(existsSync(join(backups, `nightly-${today}.db`))).toBe(true);
    expect(existsSync(join(backups, `uploads-${today}.tgz`))).toBe(true);
    expect(readdirSync(backups).filter((f) => f.includes("20991231"))).toEqual([]);
  });

  it("pings the backup's heartbeat only after a whole backup (audit O-10)", () => {
    fake("rclone");
    fakeDocker();
    const { env } = setup();
    expect(run("twc-natasa-backup", [], env).status).toBe(0);
    expect(log("heartbeat")).toBe("ARGS backup\n");
    fake("rclone", "exit 7");
    expect(run("twc-natasa-backup", [], env).status).not.toBe(0);
    expect(log("heartbeat")).toBe("ARGS backup\n");
  });

  it("fails loudly, keeping the local copies, when the off-site copy fails or isn't set up", () => {
    fake("rclone", "exit 7");
    fakeDocker();
    const { backups, env } = setup();
    const failed = run("twc-natasa-backup", [], env);
    expect(failed.status).not.toBe(0);
    expect(failed.out).toContain("backup FAILED at: rclone copy");
    expect(existsSync(join(backups, `nightly-${today}.db`))).toBe(true);
    expect(existsSync(join(backups, `uploads-${today}.tgz`))).toBe(true);

    const missing = run("twc-natasa-backup", [], { ...env, TWC_OFFSITE_ENV: join(dir, "none.env") });
    expect(missing.status).toBe(1);
    expect(missing.out).toContain("off-site copy not set up");
  });

  it("sends nothing off-site without the backup key, and keeps the local copies", () => {
    fake("rclone");
    fakeDocker();
    const { backups, env } = setup();
    const r = run("twc-natasa-backup", [], { ...env, TWC_BACKUP_KEY: join(dir, "none.key") });
    expect(r.status).toBe(1);
    expect(r.out).toContain(`can't read the backup key ${join(dir, "none.key")}`);
    expect(log("rclone")).toBe("");
    expect(existsSync(join(backups, `nightly-${today}.db`))).toBe(true);
    expect(readdirSync(backups).filter((f) => f.endsWith(".age"))).toEqual([]);
  });

  it("encrypts a missed night once, and expires an encrypted file with its plain one", () => {
    fake("rclone");
    fakeDocker();
    const { backups, env } = setup();
    const missed = join(backups, "nightly-20260101.db"), expired = join(backups, "cal-20250101.dump");
    for (const [file, days] of [[missed, 3], [expired, 40]] as const) {
      writeFileSync(file, "old");
      const when = new Date(Date.now() - days * 86400_000);
      utimesSync(file, when, when);
      if (days > 30) { writeFileSync(`${file}.age`, "sealed"); utimesSync(`${file}.age`, when, when); }
    }
    expect(run("twc-natasa-backup", [], env).status).toBe(0);
    expect(existsSync(`${missed}.age`)).toBe(true);
    expect(existsSync(expired)).toBe(false);
    expect(existsSync(`${expired}.age`)).toBe(false);
  });

  it("--key prints where the key is and its public half, and does nothing else", () => {
    fake("rclone");
    fakeDocker();
    const { backups, env } = setup();
    const r = run("twc-natasa-backup", ["--key"], env);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain(`backup key: ${join(dir, "backup.key")}`);
    expect(r.out).toContain("public key: age1fixture");
    expect(r.out).not.toContain(AGE_KEY);
    expect(readdirSync(backups)).toEqual([]);
    expect(log("rclone") + log("docker") + log("age")).toBe("");
  });

  it("--key fails, and says so, when the key can't be read", () => {
    fake("rclone");
    fakeDocker();
    const { env } = setup();
    const r = run("twc-natasa-backup", ["--key"], { ...env, TWC_BACKUP_KEY: join(dir, "none.key") });
    expect(r.status).toBe(1);
    expect(r.out).toContain(`can't read the backup key ${join(dir, "none.key")}`);
    expect(r.out).not.toContain("public key:");
  });

  it("still copies the app's backup off-site when Cal's dump fails, then exits non-zero", () => {
    fake("rclone");
    fakeDocker(true);
    const { backups, env } = setup();
    const r = run("twc-natasa-backup", [], env);
    expect(r.status).toBe(1);
    expect(r.out).toContain("Cal database dump FAILED");
    expect(r.out).toContain("backup FAILED: no Cal database dump tonight");
    expect(log("rclone")).toMatch(/^ARGS copy/m);
    expect(existsSync(join(backups, `nightly-${today}.db`))).toBe(true);
    expect(existsSync(join(backups, `cal-${today}.dump`))).toBe(false);
    expect(existsSync(join(backups, `cal-${today}.dump.tmp`))).toBe(false);
  });

  it("rebuilds tonight's archive when the old unit made it without the roster", () => {
    fake("rclone");
    fakeDocker();
    const { backups, env } = setup();
    const tgz = join(backups, `uploads-${today}.tgz`), db = join(backups, `nightly-${today}.db`);
    expect(spawnSync("tar", ["-C", env.TWC_DATA_DIR, "-czf", tgz, "uploads"]).status).toBe(0);
    writeFileSync(db, "old pair");
    writeFileSync(`${tgz}.age`, "old sealed archive");
    writeFileSync(`${db}.age`, "old sealed pair");
    expect(run("twc-natasa-backup", [], env).status).toBe(0);
    expect(spawnSync("tar", ["-tzf", tgz], { encoding: "utf8" }).stdout).toContain("roster/roster.json");
    expect(existsSync(`${tgz}.before-roster`)).toBe(true);
    expect(readFileSync(`${db}.before-roster`, "utf8")).toBe("old pair");
    // The old encrypted pair goes aside with it, and the new pair is encrypted afresh: what goes off-site has the roster.
    expect(readFileSync(`${tgz}.age.before-roster`, "utf8")).toBe("old sealed archive");
    expect(readFileSync(`${db}.age.before-roster`, "utf8")).toBe("old sealed pair");
    expect(readFileSync(`${tgz}.age`).subarray(AGE_HEADER.length + 1).equals(readFileSync(tgz))).toBe(true);
    expect(spawnSync("sqlite3", [db, "pragma quick_check"], { encoding: "utf8" }).stdout.trim()).toBe("ok");
  });

  it("keeps today's pair when the roster folder has no roster.json", () => {
    fake("rclone");
    fakeDocker();
    const { backups, env } = setup();
    rmSync(join(env.TWC_DATA_DIR, "roster/roster.json"));
    expect(run("twc-natasa-backup", [], env).status).toBe(0);
    const before = statSync(join(backups, `uploads-${today}.tgz`)).mtimeMs;
    expect(run("twc-natasa-backup", [], env).status).toBe(0);
    expect(statSync(join(backups, `uploads-${today}.tgz`)).mtimeMs).toBe(before);
    expect(existsSync(join(backups, `uploads-${today}.tgz.before-roster`))).toBe(false);
  });

  it("archives Cal's images only after a good night, and a failed archive only emails the admins", () => {
    fake("rclone");
    fakeDocker();
    const { env } = setup();
    expect(run("twc-natasa-backup", [], env).status).toBe(0);
    expect(log("cal-images")).toBe("ARGS \n");
    expect(log("alert")).toBe("");

    fake("cal-images", "exit 1");
    const r = run("twc-natasa-backup", [], env);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("Cal's images were not archived off-site tonight; the backup itself is done");
    expect(log("alert")).toContain("ARGS Cal's images were not archived off-site");
    expect(log("alert")).toContain("twc-natasa-cal-images could not put Cal's images");
  });

  it("leaves Cal's images alone on a night that failed", () => {
    fake("rclone");
    fakeDocker(true);
    const { env } = setup();
    expect(run("twc-natasa-backup", [], env).status).toBe(1);
    fake("rclone", "exit 7");
    fakeDocker();
    expect(run("twc-natasa-backup", [], env).status).not.toBe(0);
    expect(log("cal-images")).toBe("");
  });

  it("clears a failed run's leftover .tmp files", () => {
    fake("rclone");
    fakeDocker();
    const { backups, env } = setup();
    writeFileSync(join(backups, "uploads-20200101.tgz.tmp"), "half");
    expect(run("twc-natasa-backup", [], env).status).toBe(0);
    expect(existsSync(join(backups, "uploads-20200101.tgz.tmp"))).toBe(false);
  });
});

describe("twc-natasa-restore-drill", { timeout: 30_000 }, () => {
  beforeEach(() => fakeDocker());
  const copy = (day = today, admin = true, cal = true, roster?: Parameters<typeof uploadsArchive>[2]) => {
    const from = join(dir, "offsite");
    rmSync(from, { recursive: true, force: true });
    mkdirSync(from, { recursive: true });
    fixtureDb(join(from, `nightly-${day}.db`), admin);
    uploadsArchive(join(dir, "src"), join(from, `uploads-${day}.tgz`), roster);
    if (cal) writeFileSync(join(from, `cal-${day}.dump`), "PGDMP fixture");
    return from;
  };
  const drill = (from: string, scratch: string, key = join(dir, "backup.key")) =>
    run("twc-natasa-restore-drill", ["--from", from, scratch], { TWC_MIGRATIONS: MIGRATIONS, TWC_LIVE_DATA_DIR: join(dir, "live"), TWC_BACKUP_KEY: key });
  beforeEach(() => {
    fakeAge();
    writeFileSync(join(dir, "backup.key"), `${AGE_KEY}\n`);
  });
  /** The copy as the off-site bucket holds it: every file encrypted. */
  const sealed = (from = copy()) => {
    for (const f of readdirSync(from)) encrypt(join(from, f));
    return from;
  };

  it("decrypts the off-site copy with the backup key, and fails without it or with another", () => {
    const r = drill(sealed(), join(dir, "scratch"));
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain(`ok   nightly-${today}.db.age decrypts`);
    expect(r.out).toContain(`ok   uploads-${today}.tgz.age decrypts`);
    expect(r.out).toContain(`ok   cal-${today}.dump.age decrypts`);
    expect(r.out).toContain("ok   1 admin account(s)");
    expect(r.out).toContain("PASS restore drill");
    expect(readdirSync(join(dir, "scratch/download")).sort()).toEqual([`cal-${today}.dump`, `nightly-${today}.db`, `uploads-${today}.tgz`]);

    const noKey = drill(sealed(), join(dir, "scratch2"), join(dir, "none.key"));
    expect(noKey.status).toBe(1);
    expect(noKey.out).toContain("can't read the backup key");

    writeFileSync(join(dir, "other.key"), "AGE-SECRET-KEY-OTHER\n");
    const other = drill(sealed(), join(dir, "scratch3"), join(dir, "other.key"));
    expect(other.status).toBe(1);
    expect(other.out).toContain(`.age doesn't decrypt with ${join(dir, "other.key")}`);
  });

  it("downloads only the newest night's encrypted files from R2", () => {
    const bucket = sealed();
    writeFileSync(join(bucket, "nightly-20200101.db.age"), "older");
    writeFileSync(join(dir, "offsite.env"), "TWC_OFFSITE_BUCKET=bucket\n");
    fake("rclone", [
      'case "$1" in',
      `  lsf) ls -1 "${bucket}" | grep '^nightly-.*\\.db\\.age$' ;;`,
      `  copy) for f in "${bucket}"/*-${today}.*.age; do cp "$f" "$3"/; done ;;`,
      "esac",
    ].join("\n"));
    const r = run("twc-natasa-restore-drill", [join(dir, "scratch")], { TWC_MIGRATIONS: MIGRATIONS, TWC_LIVE_DATA_DIR: join(dir, "live"), TWC_BACKUP_KEY: join(dir, "backup.key"), TWC_OFFSITE_ENV: join(dir, "offsite.env") });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("PASS restore drill");
    const calls = log("rclone");
    expect(calls).toContain("ARGS lsf twcr2:bucket/nightly --include nightly-*.db.age");
    expect(calls).toContain(`--include nightly-${today}.db.age --include uploads-${today}.tgz.age --include cal-${today}.dump.age`);
  });

  it("restores the newest copy into the scratch DATA_DIR and checks it", () => {
    const r = drill(copy(), join(dir, "scratch"));
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("ok   integrity_check");
    expect(r.out).toMatch(/ok {3}user_version \d+ \(code is at \d+\)/);
    expect(r.out).toContain("ok   1 admin account(s)");
    expect(r.out).toContain(`ok   uploads-${today}.tgz: 3 files`);
    expect(r.out).toContain("ok   roster: roster.json parses, 1 photos present");
    expect(r.out).toContain("ok   cal-" + today + ".dump: 1 tables' data");
    expect(r.out).toContain("PASS restore drill");
    expect(existsSync(join(dir, "scratch/data/twc.db"))).toBe(true);
    expect(readFileSync(join(dir, "scratch/data/uploads/avatars/u1/a.webp"), "utf8")).toBe("x");
  });

  it("fails on a corrupt database, a stale copy or a copy without an admin", () => {
    const from = copy();
    writeFileSync(join(from, `nightly-${today}.db`), "SQLite format 3\0 not really a database");
    const corrupt = drill(from, join(dir, "scratch1"));
    expect(corrupt.status).toBe(1);
    expect(corrupt.out).toContain("FAIL integrity_check");

    const stale = drill(copy("20200101"), join(dir, "scratch2"));
    expect(stale.status).toBe(1);
    expect(stale.out).toContain("the off-site copy has stopped");

    const noAdmin = drill(copy(today, false), join(dir, "scratch3"));
    expect(noAdmin.status).toBe(1);
    expect(noAdmin.out).toContain("no admin account");

    const badAge = run("twc-natasa-restore-drill", ["--from", copy("20200101"), "--max-age-days", "2d", join(dir, "scratch6")], { TWC_MIGRATIONS: MIGRATIONS, TWC_LIVE_DATA_DIR: join(dir, "live") });
    expect(badAge.status).toBe(1);
    expect(badAge.out).toContain("--max-age-days must be a whole number");

    const threeDaysAgo = new Date(Date.now() - 3 * 86400_000).toISOString().slice(0, 10).replaceAll("-", "");
    const old = drill(copy(threeDaysAgo), join(dir, "scratch7"));
    expect(old.status).toBe(1);
    expect(old.out).toMatch(/hours old, more than 2 days/);

    const noCal = drill(copy(today, true, false), join(dir, "scratch4"));
    expect(noCal.status).toBe(1);
    expect(noCal.out).toContain("Cal's database wasn't backed up");

    const badCal = copy();
    writeFileSync(join(badCal, `cal-${today}.dump`), "not a dump");
    expect(drill(badCal, join(dir, "scratch5")).out).toContain("pg_restore --list can't read");
  });

  it("checks the roster: every photo there, and present whenever the server has one", () => {
    const missing = drill(copy(today, true, true, { photos: ["ada.webp", "bea.webp"], missing: "bea.webp" }), join(dir, "s1"));
    expect(missing.status).toBe(1);
    expect(missing.out).toContain("missing roster photo bea.webp");

    const empty = drill(copy(today, true, true, { photos: [] }), join(dir, "s4"));
    expect(empty.status, empty.out).toBe(0);
    expect(empty.out).toContain("ok   roster: roster.json parses, 0 photos present");

    const noFile = copy(today, true, true, { photos: ["ada.webp"] });
    writeFileSync(join(dir, "src/roster/roster.json"), JSON.stringify({ members: [{ name: "Ada", file: "ada.webp" }, { name: "Bea" }] }));
    expect(spawnSync("tar", ["-C", join(dir, "src"), "-czf", join(noFile, `uploads-${today}.tgz`), "uploads", "roster"]).status).toBe(0);
    const lostMember = drill(noFile, join(dir, "s5"));
    expect(lostMember.status).toBe(1);
    expect(lostMember.out).toContain("without a valid photo file name, so the site would drop them: Bea,");

    const none = drill(copy(today, true, true, null), join(dir, "s2"));
    expect(none.status, none.out).toBe(0);
    expect(none.out).toContain("roster: none in this backup (the server has none)");

    mkdirSync(join(dir, "live/data/roster"), { recursive: true });
    expect(drill(copy(today, true, true, null), join(dir, "s6")).status).toBe(0);
    writeFileSync(join(dir, "live/data/roster/roster.json"), "{}");
    const lost = drill(copy(today, true, true, null), join(dir, "s3"));
    expect(lost.status).toBe(1);
    expect(lost.out).toContain("the server has a roster but");
  });

  it("never writes into the live DATA_DIR or a folder that isn't empty", () => {
    const from = copy();
    mkdirSync(join(dir, "live/data"), { recursive: true });
    const live = drill(from, join(dir, "live/data/drill"));
    expect(live.status).toBe(1);
    expect(live.out).toContain("overlaps the live data");
    expect(existsSync(join(dir, "live/data/drill/data"))).toBe(false);

    mkdirSync(join(dir, "used"));
    writeFileSync(join(dir, "used/twc.db"), "keep");
    expect(drill(from, join(dir, "used")).status).toBe(1);
    expect(readFileSync(join(dir, "used/twc.db"), "utf8")).toBe("keep");
  });
});

describe("twc-natasa-drift", { timeout: 30_000 }, () => {
  const REPO = resolve(".");
  /** deploy/installed-files as [kind, repository path, installed path]. */
  const manifest = readFileSync("deploy/installed-files", "utf8").split("\n").filter((l) => l.trim() && !l.startsWith("#")).map((l) => l.split(/\s+/));
  const root = () => join(dir, "root");
  const at = (path: string) => join(root(), path);
  /** A server with every listed file installed as the repository has it, and the Caddyfile shared with another site. */
  const installAll = () => {
    const caddy: string[] = ["other.example {\n\trespond 200\n}\n"];
    for (const [kind, src, dst] of manifest) {
      mkdirSync(join(at(dst), ".."), { recursive: true });
      if (kind === "file") writeFileSync(at(dst), readFileSync(src));
      else caddy.push(readFileSync(src, "utf8"));
    }
    writeFileSync(at("/opt/nbwc/Caddyfile"), caddy.join("\n"));
  };
  const drift = () => {
    fake("alert", `printf 'SUBJECT %s\\n' "$1" >> "$log"; cat >> "$log"`);
    return run("twc-natasa-drift", [], { TWC_REPO: REPO, TWC_ROOT: root(), TWC_STATE_DIR: join(dir, "state"), TWC_ALERT: join(dir, "bin/alert") });
  };

  it("lists every unit, drop-in and script under deploy/ that the server installs, and nothing that isn't there", () => {
    for (const [kind, src, dst] of manifest) {
      expect(["file", "caddy"], src).toContain(kind);
      expect(existsSync(src), src).toBe(true);
      expect(dst, src).toMatch(/^\//);
    }
    const listed = manifest.map(([, src]) => src);
    // Every file in these folders is installed somewhere, but an example to copy and fill in by hand.
    const files = (folder: string) => readdirSync(folder, { recursive: true, encoding: "utf8" }).map((f) => `${folder}/${f}`).filter((f) => statSync(f).isFile() && !f.endsWith(".example"));
    for (const f of [...files("deploy/twc-natasa"), ...files("deploy/eve")]) expect(listed, f).toContain(f);
  });

  it("lists every local file the apex coming-soon pages load, and every file of that folder but its README and Archivo's licence", () => {
    const site = "deploy/apex-coming-soon";
    const listed = new Set(manifest.map(([, src, dst]) => `${src} ${dst}`));
    const sources = ["index.html", "constellations/index.html", "site.css"].map((f) => readFileSync(`${site}/${f}`, "utf8"));
    const local = sources.flatMap((text) => [...text.matchAll(/(?:href|src)=(?:"([^"#]*)"|'([^'#]*)')|url\(\s*["']?([^"')]+?)["']?\s*\)/g)].map((m) => m[1] ?? m[2] ?? (m[3]!.startsWith("/") ? m[3]! : `/${m[3]}`)))
      .map((ref) => ref.split("?")[0]!)
      .filter((ref) => ref.startsWith("/") && !ref.startsWith("//"))
      .map((ref) => (ref.endsWith("/") ? `${ref}index.html` : ref).slice(1));
    expect(local).toContain("constellations/index.html");
    for (const rel of new Set(local)) expect(listed, rel).toContain(`${site}/${rel} /opt/nbwc/site/${rel}`);
    const files = readdirSync(site, { recursive: true, encoding: "utf8" }).filter((f) => statSync(`${site}/${f}`).isFile() && f !== "README.md" && f !== "archivo-OFL.txt");
    for (const f of files) expect(listed, f).toContain(`${site}/${f} /opt/nbwc/site/${f}`);
  });

  it("says nothing and emails nobody when every installed file is the repository's", () => {
    installAll();
    const r = drift();
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("every installed file matches the repository");
    expect(log("alert")).toBe("");
  });

  it("emails once when an installed file is edited, again only when the list changes, and stops when it is put back", () => {
    installAll();
    const unit = at("/etc/systemd/system/twc-natasa.service");
    appendFileSync(unit, "MemoryMax=1G\n");
    let r = drift();
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("differs: /etc/systemd/system/twc-natasa.service (from deploy/twc-natasa/twc-natasa.service)");
    expect(log("alert")).toContain("SUBJECT Server files differ from the repository");
    expect(log("alert")).toContain("differs: /etc/systemd/system/twc-natasa.service");
    // The same list the next night: in the journal, not emailed again.
    rmSync(join(dir, "alert.log"));
    r = drift();
    expect(r.out).toContain("differs: /etc/systemd/system/twc-natasa.service");
    expect(r.out).toContain("already emailed");
    expect(log("alert")).toBe("");
    // A second difference changes the list: emailed again, with both.
    rmSync(at("/usr/local/sbin/twc-natasa-backup"));
    r = drift();
    expect(log("alert")).toContain("not installed: /usr/local/sbin/twc-natasa-backup (from deploy/twc-natasa/twc-natasa-backup)");
    expect(log("alert")).toContain("differs: /etc/systemd/system/twc-natasa.service");
    // Put back: clean, and a later difference is emailed again.
    installAll();
    rmSync(join(dir, "alert.log"));
    expect(drift().out).toContain("every installed file matches the repository");
    appendFileSync(unit, "\n");
    drift();
    expect(log("alert")).toContain("differs: /etc/systemd/system/twc-natasa.service");
  });

  it("compares the app's and Cal's site blocks in the shared Caddyfile, and only those", () => {
    installAll();
    const caddyfile = at("/opt/nbwc/Caddyfile");
    // Another site's block is not this repository's business.
    writeFileSync(caddyfile, readFileSync(caddyfile, "utf8").replace("respond 200", "respond 204"));
    expect(drift().out).toContain("every installed file matches the repository");
    // A rule taken out of the app's block is found.
    writeFileSync(caddyfile, readFileSync(caddyfile, "utf8").replace("\trespond @direct 403\n", ""));
    const r = drift();
    expect(r.out).toContain("differs: the block 'new.thewomenscollective.club' in /opt/nbwc/Caddyfile (from deploy/caddy/new.thewomenscollective.club.caddy)");
    expect(r.out).not.toContain("cal.thewomenscollective.club' in");
  });

  it("reports a drop-in, unit or script of this app's made on the server and tracked nowhere, but not an undo copy", () => {
    installAll();
    mkdirSync(at("/etc/systemd/system/twc-eve.service.d"), { recursive: true });
    writeFileSync(at("/etc/systemd/system/twc-eve.service.d/90-vps-budget.conf"), "[Service]\nMemoryMax=1G\n");
    writeFileSync(at("/usr/local/sbin/twc-natasa-deploy.before-o12-20261205T000000Z"), "old");
    writeFileSync(at("/etc/systemd/system/twc-other.service"), "[Service]\n");
    writeFileSync(at("/usr/local/sbin/twc-eve-tool"), "#!/bin/sh\n");
    symlinkSync(at("/etc/systemd/system/twc-natasa.service"), at("/etc/systemd/system/twc-natasa-extra.service"));
    mkdirSync(at("/etc/systemd/system/multi-user.target.wants"), { recursive: true });
    symlinkSync(at("/etc/systemd/system/twc-natasa.service"), at("/etc/systemd/system/multi-user.target.wants/twc-natasa.service"));
    const r = drift();
    expect(r.out).toContain("not tracked: /usr/local/sbin/twc-eve-tool");
    expect(r.out).toContain("not tracked: /etc/systemd/system/twc-natasa-extra.service");
    expect(r.out).not.toContain("multi-user.target.wants");
    expect(r.out).toContain("not tracked: /etc/systemd/system/twc-eve.service.d/90-vps-budget.conf");
    expect(r.out).not.toContain("before-o12");
    expect(r.out).not.toContain("twc-other.service");
    expect(log("alert")).toContain("not tracked: /etc/systemd/system/twc-eve.service.d/90-vps-budget.conf");
  });

  it("fails loudly, without an email of its own, when the alert can't be sent or the list can't be read", () => {
    installAll();
    rmSync(at("/opt/cal/compose.yaml"));
    fake("alert", "exit 1");
    const r = run("twc-natasa-drift", [], { TWC_REPO: REPO, TWC_ROOT: root(), TWC_STATE_DIR: join(dir, "state"), TWC_ALERT: join(dir, "bin/alert") });
    expect(r.status).not.toBe(0);
    expect(existsSync(join(dir, "state/reported"))).toBe(false);
    const missing = run("twc-natasa-drift", [], { TWC_REPO: join(dir, "nowhere"), TWC_ROOT: root(), TWC_STATE_DIR: join(dir, "state"), TWC_ALERT: join(dir, "bin/alert") });
    expect(missing.status).toBe(1);
    expect(missing.out).toContain("can't read");
  });
});

describe("twc-natasa-cal-contract", { timeout: 30_000 }, () => {
  const TAG = "v2026.12.01";
  /** The script with its paths in the test folder and docker, curl, git, flock, chown, runuser and sleep faked. The
   * fake runuser keeps the suite's environment in runuser.env and answers the suite with `suite`'s exit status. */
  const contract = ({ tag = TAG, web = "200", api = "401", suite = 0, downFails = 0 } = {}) => {
    mkdirSync(join(dir, "sandbox"), { recursive: true });
    mkdirSync(join(dir, "work"), { recursive: true });
    writeFileSync(join(dir, "sandbox/compose.yaml"), readFileSync(resolve("deploy/cal-sandbox/compose.yaml")));
    for (const name of ["flock", "chown", "sleep"]) fake(name);
    // Logs whether the sandbox's .env was there for each teardown, and any of its settings compose inherits from the caller;
    // the teardown numbered `downFails` (1 the first) fails.
    fake("docker", [
      `[ "$1" = compose ] && [ -n "$CAL_IMAGE_TAG$POSTGRES_PASSWORD" ] && echo INHERITED >> "$log"`,
      'case "$*" in',
      '  *"exec -i"*) { echo STDIN; cat; } >> "$log" ;;',
      `  *" down -v"*) [ -f "${join(dir, "sandbox/.env")}" ] && echo "ENV for down" >> "$log"`,
      '    n=$(($(cat "$0.downs" 2>/dev/null || echo 0) + 1)); echo $n > "$0.downs"',
      `    [ $n -eq ${downFails} ] && exit 1 ;;`,
      "esac",
      "exit 0",
    ].join("\n"));
    fake("curl", `case "$*" in *127.0.0.1:3190*) printf ${web} ;; *127.0.0.1:3191*) printf ${api} ;; *) printf 000 ;; esac`);
    fake("git", '[ "$1" = clone ] && mkdir -p "$5"');
    fake("runuser", `shift 3\ncase "$*" in *test:cal-contract*) env | sort > "$log.env"; exit ${suite} ;; esac`);
    return run("twc-natasa-cal-contract", tag ? [tag] : [], {
      TWC_PATH: `${join(dir, "bin")}:/usr/bin:/bin:/usr/sbin:/sbin`,
      TWC_REPO: join(dir, "repo"),
      TWC_CAL_SANDBOX: join(dir, "sandbox"),
      TWC_LOCK_DIR: dir,
      TWC_WORK_ROOT: join(dir, "work"),
      TWC_CAL_WAIT_SECONDS: "10",
      ROOT_ONLY_PROBE: "root's",
      CAL_IMAGE_TAG: "live-tag",
      [["POSTGRES", "PASSWORD"].join("_")]: "live-password",
    });
  };
  const suiteEnv = () => Object.fromEntries(readFileSync(join(dir, "runuser.log.env"), "utf8").trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  const composeCalls = () => log("docker").split("\n").filter((l) => l.startsWith("ARGS compose")).map((l) => l.replace(/^ARGS compose -p cal-sandbox -f \S+ --project-directory \S+ /, ""));

  it("runs the suite as the build user against an empty sandbox on the tag, seeded with a hashed key, then removes it", () => {
    const r = contract();
    expect(r.out).toContain(`the Cal contract passed against cal-web:${TAG}`);
    expect(r.status).toBe(0);
    expect(composeCalls()).toEqual([
      "down -v --remove-orphans", "up -d postgres redis mailpit web", "up -d api", "down -v --remove-orphans",
    ]);
    const env = suiteEnv();
    expect(env).toMatchObject({ CAL_CONTRACT_API_URL: "http://127.0.0.1:3191", CAL_CONTRACT_WEB_URL: "http://127.0.0.1:3190" });
    expect(env.CAL_CONTRACT_API_KEY).toMatch(/^cal_[0-9a-f]{32}$/);
    expect(env.ROOT_ONLY_PROBE).toBeUndefined();
    const key = env.CAL_CONTRACT_API_KEY.slice(4);
    const seed = log("docker").slice(log("docker").indexOf("STDIN"));
    expect(seed).toContain(`'${createHash("sha256").update(key).digest("hex")}'`);
    expect(seed).not.toContain(key);
    expect(seed).not.toMatch(/thewomenscollective/);
    for (const name of ["docker", "curl", "git", "runuser", "chown", "flock"]) expect(log(name)).not.toContain(key);
    expect(existsSync(join(dir, "sandbox/.env"))).toBe(false);
    expect(readdirSync(join(dir, "work"))).toEqual([]);
    expect(log("docker").match(/^ENV for down$/gm)).toHaveLength(2);
    expect(log("docker")).not.toContain("INHERITED");
  });

  it("stops before starting anything when an earlier sandbox can't be removed", () => {
    const r = contract({ downFails: 1 });
    expect(r.status).toBe(1);
    expect(r.out).toContain("could not remove an earlier sandbox");
    expect(composeCalls().filter((c) => c.startsWith("up"))).toEqual([]);
    expect(existsSync(join(dir, "sandbox/.env"))).toBe(false);
  });

  it("fails a passing suite when the sandbox can't be removed after it", () => {
    const r = contract({ downFails: 2 });
    expect(r.out).toContain("the Cal contract passed");
    expect(r.out).toContain("could not remove the sandbox");
    expect(r.status).toBe(1);
  });

  it("fails when the suite fails, and still removes the sandbox and its .env", () => {
    const r = contract({ suite: 1 });
    expect(r.status).toBe(1);
    expect(r.out).toContain("the Cal contract FAILED");
    expect(composeCalls().slice(-2)).toEqual(["logs --no-color --tail=200 api web", "down -v --remove-orphans"]);
    expect(existsSync(join(dir, "sandbox/.env"))).toBe(false);
  });

  it("gives up on a web that never comes up without seeding or starting the API", () => {
    const r = contract({ web: "000" });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain(`the sandbox's web (cal-web:${TAG}) did not come up`);
    expect(log("docker")).not.toContain("STDIN");
    expect(composeCalls()).not.toContain("up -d api");
    expect(composeCalls().at(-1)).toBe("down -v --remove-orphans");
  });

  it("refuses to run without a tag", () => {
    expect(contract({ tag: "" }).status).toBe(2);
    expect(log("docker")).toBe("");
  });

  it("keeps the sandbox off the live Cal: its own project, loopback ports, mail to Mailpit", () => {
    const compose = readFileSync(resolve("deploy/cal-sandbox/compose.yaml"), "utf8");
    expect(compose).toMatch(/^name: cal-sandbox$/m);
    expect([...compose.matchAll(/^ {6}- "(.+)"$/gm)].map((m) => m[1])).toEqual(["127.0.0.1:3190:3000", "127.0.0.1:3191:3181"]);
    expect([...compose.matchAll(/container_name: (\S+)/g)].map((m) => m[1])).toEqual([
      "cal-sandbox-postgres", "cal-sandbox-redis", "cal-sandbox-mailpit", "cal-sandbox-web", "cal-sandbox-api",
    ]);
    expect(compose).not.toMatch(/172\.18\.0\.1|\/opt\/cal\/|external:/);
    expect(compose).toMatch(/env_file: \.env\n/);
    const script = readFileSync(join(SCRIPTS, "twc-natasa-cal-contract"), "utf8");
    expect(script).toContain("EMAIL_SERVER_HOST=mailpit");
    expect(script).not.toMatch(/\/opt\/cal\/|pg_restore|\.dump/);
  });
});

describe("twc-natasa-cal-images", { timeout: 30_000 }, () => {
  const TAG = "d711c52f";
  const remote = (f = "") => join(dir, "r2/bucket/cal-images", f);
  /** docker with the images in `images` ("ref id" lines): save writes a tar whose config blobs are named by the ids, as
   *  docker save does, with the refs in `repositories`; load reads one back. */
  const fakeImages = () => fake("docker", [
    `images="${dir}/images"`,
    'case $1 in',
    '  image) line=$(grep "^$5 " "$images") || { echo "Error: No such image: $5" >&2; exit 1; }; echo "${line#* }" ;;',
    '  save) shift; t=$(mktemp -d); mkdir -p "$t/blobs/sha256"',
    '    for ref in "$@"; do id=$(grep "^$ref " "$images" | cut -d " " -f 2); echo "$ref" > "$t/blobs/sha256/${id#sha256:}"; echo "$ref" >> "$t/repositories"; done',
    '    tar -cf - -C "$t" blobs repositories; rm -rf "$t" ;;',
    '  load) t=$(mktemp -d); tar -xf - -C "$t"; while read -r ref; do echo "$ref sha256:id-$ref" >> "$images"; echo "Loaded image: $ref"; done < "$t/repositories"; rm -rf "$t" ;;',
    "esac",
  ].join("\n"));
  /** rclone on a folder standing in for R2: lsf, cat, copy (either way, --immutable), check and deletefile. */
  const fakeRclone = () => fake("rclone", [
    `at() { case $1 in twcr2:*) printf '%s/r2/%s' "${dir}" "\${1#twcr2:}" ;; *) printf %s "$1" ;; esac; }`,
    "cmd=$1; shift",
    "case $cmd in",
    `  lsf) d=$(at "$1"); [ -d "$d" ] || exit 0; for f in "$d"/*; do [ -f "$f" ] && printf '%s;%s\\n' "$(date -r "$f" '+%Y-%m-%d %H:%M:%S')" "\${f##*/}"; done; exit 0 ;;`,
    '  cat) cat "$(at "$1")" ;;',
    '  copy) s=$(at "$1"); t=$(at "$2"); shift 2; inc="*"; while [ $# -gt 0 ]; do [ "$1" = --include ] && inc=$2; shift; done',
    '    mkdir -p "$t"; for f in "$s"/$inc; do [ -f "$f" ] || continue; if [ -e "$t/${f##*/}" ]; then cmp -s "$f" "$t/${f##*/}" || exit 1; else cp "$f" "$t/"; fi; done ;;',
    "  check) ;;",
    '  deletefile) rm "$(at "$1")" ;;',
    "esac",
  ].join("\n"));
  const setup = (tag = TAG) => {
    fakeAge();
    fakeImages();
    fakeRclone();
    fake("flock");
    fake("ionice", 'shift 2\nexec "$@"');
    fake("zstd", "cat");
    mkdirSync(join(dir, "work"), { recursive: true });
    writeFileSync(join(dir, "images"), ids());
    writeFileSync(join(dir, "offsite.env"), "TWC_OFFSITE_BUCKET=bucket\n");
    writeFileSync(join(dir, "backup.key"), `${AGE_KEY}\n`);
    writeFileSync(join(dir, "cal.env"), `${["POSTGRES", "PASSWORD"].join("_")}=cal-secret-7c1e\nCAL_IMAGE_TAG=${tag}\n`);
    return { TWC_OFFSITE_ENV: join(dir, "offsite.env"), TWC_BACKUP_KEY: join(dir, "backup.key"), TWC_CAL_ENV: join(dir, "cal.env"), TWC_WORK_ROOT: join(dir, "work"), TWC_LOCK_DIR: dir, TWC_ZSTD: "zstd" };
  };
  function ids(tag = TAG) { return `cal-web:${tag} sha256:id-cal-web:${tag}\ncal-api:${tag} sha256:id-cal-api:${tag}\n`; }
  const sealed = (text: string) => `${AGE_HEADER}\n${text}`;
  /** Files put in R2 by hand, dated `daysAgo`: an ids file holds the tag's ids, encrypted; an archive only a stand-in. */
  const inR2 = (daysAgo: number, ...files: string[]) => {
    mkdirSync(remote(), { recursive: true });
    const when = new Date(Date.now() - daysAgo * 86400_000);
    for (const f of files) { writeFileSync(remote(f), f.endsWith(".ids.age") ? sealed(ids(f.slice(4, -8))) : sealed("tar")); utimesSync(remote(f), when, when); }
  };
  /** The names in an archive R2 holds, decrypted the fake way and unpacked by cat. */
  const archived = (f: string) => {
    const tar = join(dir, "unsealed.tar");
    const bytes = readFileSync(remote(f));
    writeFileSync(tar, bytes.subarray(bytes.indexOf(10) + 1));
    return spawnSync("tar", ["-tf", tar], { encoding: "utf8" }).stdout.split("\n").filter(Boolean).sort();
  };
  const deletes = () => log("rclone").split("\n").filter((l) => l.startsWith("ARGS deletefile")).map((l) => l.split(" ")[2].replace("twcr2:bucket/cal-images/", ""));

  it("puts the current tag's two images in R2 once, encrypted and compressed, its ids encrypted and last, and leaves no copy behind", () => {
    const env = setup();
    const r = run("twc-natasa-cal-images", [], env);
    expect(r.status, r.out).toBe(0);
    expect(readdirSync(remote()).sort()).toEqual([`cal-${TAG}.ids.age`, `cal-${TAG}.tar.zst.age`]);
    expect(archived(`cal-${TAG}.tar.zst.age`)).toEqual(expect.arrayContaining([`blobs/sha256/id-cal-api:${TAG}`, `blobs/sha256/id-cal-web:${TAG}`]));
    expect(readFileSync(remote(`cal-${TAG}.ids.age`), "utf8")).toBe(sealed(ids()));
    const copies = log("rclone").split("\n").filter((l) => l.startsWith("ARGS copy"));
    expect(copies.map((l) => l.match(/--include (\S+)/)![1])).toEqual([`cal-${TAG}.tar.zst.age`, `cal-${TAG}.ids.age`]);
    for (const c of copies) for (const flag of ["--immutable", "--checksum", "--s3-no-head"]) expect(c).toContain(flag);
    expect(log("ionice")).toMatch(/^ARGS -c 3 zstd -q -T1 -3$/m);
    expect(log("ionice")).toMatch(/^ARGS -c 3 age -e -r age1fixture /m);
    expect(log("flock").split("\n").filter(Boolean)).toEqual(["ARGS -w 3600 9", "ARGS -w 3600 8"]);
    expect(readdirSync(join(dir, "work"))).toEqual([]);
    for (const name of ["rclone", "docker", "age", "ionice", "flock"]) expect(log(name)).not.toContain("cal-secret");

    const again = run("twc-natasa-cal-images", [], env);
    expect(again.status, again.out).toBe(0);
    expect(again.out).toContain(`Cal's images for ${TAG} are already in twcr2:bucket/cal-images`);
    expect(log("docker").match(/^ARGS save/gm)).toHaveLength(1);
  });

  it("uses gzip where zstd is missing", () => {
    const env = setup();
    expect(run("twc-natasa-cal-images", [], { ...env, TWC_ZSTD: "no-such-zstd" }).status).toBe(0);
    expect(readdirSync(remote()).sort()).toEqual([`cal-${TAG}.ids.age`, `cal-${TAG}.tar.gz.age`]);
  });

  it.each([["an archive without its ids", [`cal-${TAG}.tar.zst.age`]], ["ids without their archive", [`cal-${TAG}.ids.age`]]])("makes the tag again over %s, which is not a whole archive", (_, part) => {
    const env = setup();
    inR2(1, ...part);
    const r = run("twc-natasa-cal-images", [], env);
    expect(r.status, r.out).toBe(0);
    expect(deletes()).toEqual(part);
    expect(readdirSync(remote()).sort()).toEqual([`cal-${TAG}.ids.age`, `cal-${TAG}.tar.zst.age`]);
    expect(archived(`cal-${TAG}.tar.zst.age`)).toContain(`blobs/sha256/id-cal-web:${TAG}`);
  });

  it("keeps the current tag and the newest other whole one, by exact name, and removes the rest, ids first", () => {
    const env = setup();
    inR2(30, "cal-old.ids.age", "cal-old.tar.zst.age", "cal-half.tar.zst.age");
    inR2(10, "cal-v1.tar.x.ids.age", "cal-v1.tar.x.tar.zst.age");
    inR2(5, "cal-orphan.ids.age", "cal-v1.tar.x.tar.gz.age");
    const r = run("twc-natasa-cal-images", [], env);
    expect(r.status, r.out).toBe(0);
    expect(readdirSync(remote()).sort()).toEqual([`cal-${TAG}.ids.age`, `cal-${TAG}.tar.zst.age`, "cal-v1.tar.x.ids.age", "cal-v1.tar.x.tar.zst.age"]);
    const gone = deletes();
    expect(gone.sort()).toEqual(["cal-half.tar.zst.age", "cal-old.ids.age", "cal-old.tar.zst.age", "cal-orphan.ids.age", "cal-v1.tar.x.tar.gz.age"]);
    expect(deletes().indexOf("cal-old.ids.age")).toBeLessThan(deletes().indexOf("cal-old.tar.zst.age"));
    expect(r.out).toContain(`removed cal-old.ids.age (kept: ${TAG} and v1.tar.x)`);
  });

  it("uploads nothing when an image is missing, the tag is unreadable, or the VPS stays busy; refuses stray arguments", () => {
    let env = setup();
    writeFileSync(join(dir, "images"), `cal-web:${TAG} sha256:id-cal-web:${TAG}\n`);
    expect(run("twc-natasa-cal-images", [], env).status).not.toBe(0);
    expect(existsSync(remote())).toBe(false);

    env = setup("");
    const untagged = run("twc-natasa-cal-images", [], env);
    expect([untagged.status, untagged.out.includes(`no valid CAL_IMAGE_TAG in ${join(dir, "cal.env")}`)]).toEqual([1, true]);

    env = setup();
    fake("flock", '[ "$3" = 8 ] && exit 1\nexit 0');
    const busy = run("twc-natasa-cal-images", [], env);
    expect(busy.status).toBe(1);
    expect(busy.out).toContain("Cal's images wait for the next night");
    expect(log("docker")).not.toMatch(/^ARGS save/m);
    expect(existsSync(remote())).toBe(false);

    for (const args of [["--restore", TAG, "extra"], ["--check", TAG, "extra"], ["extra"]]) expect(run("twc-natasa-cal-images", args, env).status).toBe(2);
  });

  it("--check reads the newest archive through to its names and finds both images, loading nothing", () => {
    const env = setup();
    expect(run("twc-natasa-cal-images", [], env).status).toBe(0);
    const r = run("twc-natasa-cal-images", ["--check"], env);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain(`ok   cal-web:${TAG} sha256:id-cal-web:${TAG} is in cal-${TAG}.tar.zst.age`);
    expect(r.out).toContain(`PASS cal-${TAG}.tar.zst.age decrypts, unpacks and holds both images`);
    expect(log("docker")).not.toMatch(/^ARGS load/m);
    expect(readdirSync(join(dir, "work"))).toEqual([]);

    writeFileSync(remote(`cal-${TAG}.ids.age`), sealed(`cal-web:${TAG} sha256:id-cal-web:${TAG}\ncal-api:${TAG} sha256:missing\n`));
    const wrong = run("twc-natasa-cal-images", ["--check", TAG], env);
    expect(wrong.status).toBe(1);
    expect(wrong.out).toContain(`cal-${TAG}.tar.zst.age does not hold cal-api:${TAG} (sha256:missing)`);

    const unpack = run("twc-natasa-cal-images", ["--check"], { ...env, TWC_ZSTD: "no-such-zstd" });
    expect(unpack.status).toBe(1);
    expect(unpack.out).toContain("needs no-such-zstd to unpack: apt-get install -y zstd");
  });

  it("--restore loads the newest archive and checks both loaded image ids", () => {
    const env = setup();
    expect(run("twc-natasa-cal-images", [], env).status).toBe(0);
    writeFileSync(join(dir, "images"), "");
    const r = run("twc-natasa-cal-images", ["--restore"], env);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain(`ok   cal-web:${TAG} sha256:id-cal-web:${TAG}`);
    expect(r.out).toContain(`ok   cal-api:${TAG} sha256:id-cal-api:${TAG}`);
    expect(r.out).toContain(`set CAL_IMAGE_TAG=${TAG} in ${join(dir, "cal.env")}`);
    expect(readdirSync(join(dir, "work"))).toEqual([]);

    writeFileSync(join(dir, "images"), "");
    writeFileSync(remote(`cal-${TAG}.ids.age`), sealed(`cal-web:${TAG} sha256:other\ncal-api:${TAG} sha256:id-cal-api:${TAG}\n`));
    const wrong = run("twc-natasa-cal-images", ["--restore", TAG], env);
    expect(wrong.status).toBe(1);
    expect(wrong.out).toContain(`cal-web:${TAG} loaded as sha256:id-cal-web:${TAG}, but the archive recorded sha256:other`);

    writeFileSync(remote(`cal-${TAG}.ids.age`), sealed(`cal-web:${TAG} sha256:id-cal-web:${TAG}\n`));
    const short = run("twc-natasa-cal-images", ["--restore", TAG], env);
    expect(short.status).toBe(1);
    expect(short.out).toContain(`the ids file for ${TAG} doesn't name exactly cal-web:${TAG} and cal-api:${TAG}`);
    expect(log("docker").match(/^ARGS load/gm)).toHaveLength(2);

    const none = run("twc-natasa-cal-images", ["--restore", "nothere"], env);
    expect(none.status).toBe(1);
    expect(none.out).toContain("has no whole archive for nothere");
  });
});
