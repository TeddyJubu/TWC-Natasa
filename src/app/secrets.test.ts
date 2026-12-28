// Secret guard: `.env` stays tracked because the server builds `main` with its public VITE_ values, so nothing
// tracked may ever hold a server secret. Real secrets go in the server's environment or .env.local (gitignored).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Then the preview PIN (under both names it is passed by), the assistant's shared secret and model key, the demo
// accounts' password and Cal's database password; last, the club's Stripe key, webhook secret and
// read-only contract-check key (membership payments); last, admin Mail's Google client secret and the key its stored
// Gmail token is encrypted with, and the component workbench's browser key.
const SECRET_NAMES = "BETTER_AUTH_SECRET|CF_EMAIL_API_TOKEN|GOOGLE_CLIENT_SECRET|BEEHIIV_API_KEY|CAL_API_KEY|CAL_ACCOUNTS|SECRET_ACCESS_KEY|secret_access_key|SITE_PIN|SMOKE_PIN|EVE_SHARED_SECRET|ANTHROPIC_API_KEY|FIREWORKS_API_KEY|NOTION_API_KEY|DEMO_PASSWORD|POSTGRES_PASSWORD|MEMBERSHIP_STRIPE_SECRET_KEY|MEMBERSHIP_STRIPE_WEBHOOK_SECRET|MEMBERSHIP_STRIPE_CONTRACT_KEY|MEMBERSHIP_STRIPE_SETUP_KEY|GMAIL_CLIENT_SECRET|GMAIL_TOKEN_KEY|VAPID_PRIVATE_KEY|VAPID_PUBLIC_KEY|BROWSERBASE_API_KEY|MESSAGES_SECRET";
// A value assigned to a secret name in any env/YAML/JSON/TOML/shell form (`KEY=v`, `KEY: v`, `"KEY": "v"`).
// Not a value: empty, `$VAR`/`${VAR}`, `<placeholder>`, `process.env…` reads, `: string` type annotations, a comment,
// and the `?message}` of a shell or compose `${NAME:?message}`, which only requires the variable.
const SECRET_VALUE = new RegExp(`(?:${SECRET_NAMES})["']?[ \\t]*[:=][ \\t]*["']?(?![\\s$<"'#]|process\\b|string\\b|\\?[^}\\n]*\\})[^\\s"'#$<]`);

/** True when `text` assigns a value to a server secret. */
export const hasSecret = (text: string) => SECRET_VALUE.test(text);

// Names built at runtime so this file never contains a literal that trips the repo scan below; it is scanned too.
const [AUTH, EMAIL, GOOGLE] = SECRET_NAMES.split("|");

describe("hasSecret", () => {
  it.each([
    ["an env line", `${AUTH}=abc`],
    ["an exported value", `export ${EMAIL}="hunter2"`],
    ["a JSON value", `{"vars": {"${GOOGLE}": "s3cr3t-value"}}`],
    ["unquoted YAML", `env:\n  ${EMAIL}: abcdef123456`],
    ["an inline assignment", `FOO=1 ${AUTH}=abc node server.mjs`],
    ["a short JSON value", `{"${GOOGLE}":"abc"}`],
  ])("flags %s", (_, text) => expect(hasSecret(text)).toBe(true));

  it.each([
    ["reading the env in code", `const secret = process.env['${AUTH}'];`],
    ["empty example entries", `# ${AUTH}=\n${EMAIL}=`],
    ["an empty entry before another line", `${EMAIL}=\nVITE_SITE_URL=https://example.com`],
    ["forwarding a variable", `${AUTH}=\${${AUTH}}\n${EMAIL}=$EMAIL`],
    ["a placeholder", `${GOOGLE}=<your secret>`],
    ["a type declaration", `interface Env { ${EMAIL}: string; ${AUTH}?: string }`],
    ["a commented-out example with no value", `# ${GOOGLE}=                      # secret`],
    ["a compose file requiring the variable", `environment:\n  ${AUTH}: \${${AUTH}:?}\n  ${EMAIL}: \${${EMAIL}:?set it in .env}`],
  ])("ignores %s", (_, text) => expect(hasSecret(text)).toBe(false));

  it("still flags a default written into an expansion", () => {
    expect(hasSecret(`${AUTH}: \${${AUTH}:-hunter2}`)).toBe(true);
  });
});

describe("the guard's names", () => {
  const names = SECRET_NAMES.split("|");

  it.each(names)("flag a value assigned to %s", (name) => {
    expect(hasSecret(`${name}=abc123`)).toBe(true);
    expect(hasSecret(`"${name}": "abc123"`)).toBe(true);
    expect(hasSecret(`${name}=`)).toBe(false);
  });

  it("include the preview PIN, the assistant's secret, the model key, the demo password and Cal's database password", () => {
    expect(names).toEqual(expect.arrayContaining(["SITE_PIN", "SMOKE_PIN", "EVE_SHARED_SECRET", "ANTHROPIC_API_KEY", "FIREWORKS_API_KEY", "DEMO_PASSWORD", "POSTGRES_PASSWORD"]));
  });

  // So the next secret the code learns to read can't be left out: every environment name read in the app, its
  // scripts and the assistant that is named like a secret is one the guard knows.
  it("cover every secret-like environment name the code reads", () => {
    const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return entry.name === "node_modules" || entry.name === "generated" ? [] : sources(path);
      return /\.(ts|tsx|mjs)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
    });
    const read = /(?:process\.env|\benv)(?:\.|\[["']|\(["'])([A-Z][A-Z0-9_]*)/g;
    const secretLike = /(?:SECRET|TOKEN|PASSWORD|_KEY|_PIN|ACCOUNTS)$/;
    const found = new Set<string>();
    for (const file of [...sources("src"), ...sources("scripts"), ...sources("eve/agent"), "server.mjs"])
      for (const match of readFileSync(file, "utf8").matchAll(read)) if (secretLike.test(match[1])) found.add(match[1]);
    expect([...found]).toEqual(expect.arrayContaining(["BETTER_AUTH_SECRET", "SITE_PIN", "EVE_SHARED_SECRET", "DEMO_PASSWORD"]));
    expect([...found].filter((name) => !names.includes(name))).toEqual([]);
  });
});

describe("tracked files", () => {
  it("contain no server secret", () => {
    // Tracked plus new not-yet-ignored files, so a secret fails before it's committed (.env.local is ignored).
    const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
      .split("\0")
      .filter((f) => f && existsSync(f));
    expect(files).toContain(".env");
    const hits = files.filter((f) => {
      const buf = readFileSync(f);
      return !buf.subarray(0, 8000).includes(0) && hasSecret(buf.toString("utf8"));
    });
    expect(hits).toEqual([]);
  });

  // An argument list is readable by every user on the server while the command runs; the environment is not.
  it("README never passes a secret as an argument of sudo or env", () => {
    const asArgument = new RegExp(`\\b(?:sudo|env)\\b[^\\n]*\\b(?:${SECRET_NAMES})=`);
    // A command continued over several lines (a trailing backslash or `&&`) is read as the one line it is.
    const commands = readFileSync("README.md", "utf8").replace(/\\[ \t]*\n/g, " ").replace(/&&[ \t]*\n/g, "&& ").split("\n");
    expect(commands.filter((line) => asArgument.test(line))).toEqual([]);
    // The documented way to choose the demo password: read inside the service user's shell, then exported there.
    // Matched whole, so no option carrying it can slip in between.
    const seed = /^sudo -u www-data bash -c 'read -rs DEMO_PASSWORD && export DEMO_PASSWORD &&[ \t]+DATA_DIR=[^ \t]+[ \t]+node[ \t]+--experimental-strip-types[ \t]+scripts\/seed-demo\.ts --confirm'$/;
    expect(commands.filter((line) => seed.test(line))).toHaveLength(1);
    expect(commands.filter((line) => /seed-demo\.ts[^\n]*--password/.test(line))).toEqual([]);
    expect(asArgument.test(`sudo -u www-data env DATA_DIR=/data ${AUTH}=<a secret> node server.mjs`)).toBe(true);
    expect(asArgument.test(`sudo -u www-data bash -c 'read -rs ${AUTH} && export ${AUTH} && DATA_DIR=/data node server.mjs'`)).toBe(false);
  });

  it(".env holds only public VITE_ values", () => {
    const names = readFileSync(".env", "utf8").split("\n").filter((l) => /^\s*[A-Z_]+=/.test(l)).map((l) => l.split("=")[0].trim());
    expect(names.filter((n) => !n.startsWith("VITE_"))).toEqual([]);
    expect(names.filter((n) => /SUPABASE/.test(n))).toEqual([]);
  });
});
