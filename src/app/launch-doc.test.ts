// docs/LAUNCH.md is run by hand on launch day by someone who may never have seen the project (SYE-99), so what it says
// about the code is held to the code here, the way stripe-setup-doc.test.ts holds docs/STRIPE-SETUP.md: the settings
// table to the names the server reads, the smoke check's counts to scripts/smoke-cutover.ts, the outbox and live-check
// lines to their schema and script. docs/LEGAL-PAGES-REQUIRED.md is held to the outside services the pages load.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkProductionEnv } from "@/server/secret";
import { PIN_COOKIE } from "@/server/site-pin";
import { contentSecurityPolicy, SECURITY_HEADERS } from "./security-headers";
import { TICKET_KEEP_DAYS } from "@/features/tickets/sweep.server";
import { STATS_DAYS } from "@/features/leads/leads.server";
import { checks } from "../../scripts/smoke-cutover";
import { ACCESS_CHECKS, ZIP } from "../../scripts/live-check-core";

const launch = readFileSync("docs/LAUNCH.md", "utf8");
const legal = readFileSync("docs/LEGAL-PAGES-REQUIRED.md", "utf8").replace(/\s+/g, " ");
const flat = (text: string) => text.replace(/\s+/g, " ");
const section = (doc: string, heading: string) => {
  const start = doc.indexOf(`\n## ${heading}`);
  expect(start, heading).toBeGreaterThan(-1);
  const end = doc.indexOf("\n## ", start + 1);
  return doc.slice(start, end < 0 ? undefined : end);
};

// Vite's own flags (import.meta.env) and the build-time VITE_ values in the tracked .env are not server settings.
const NOT_SERVER = new Set(["DEV", "PROD", "SSR"]);
const ENV_READ = [
  /\b(?:process\.env|env)\??\.([A-Z][A-Z0-9_]+)/g,
  /\b(?:process\.env|env)\[\s*["'`]([A-Z][A-Z0-9_]+)["'`]\s*\]/g,
  /\benv\(\s*["'`]([A-Z][A-Z0-9_]+)["'`]/g,
];
function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (path !== join("src", "test")) sources(path, out);
    } else if (/\.(ts|tsx|mjs)$/.test(name) && !/\.test\./.test(name)) out.push(path);
  }
  return out;
}
function settingsTheServerReads(): Set<string> {
  const names = new Set<string>();
  for (const file of [...sources("src"), "server.mjs"]) {
    const text = readFileSync(file, "utf8");
    for (const pattern of ENV_READ) for (const m of text.matchAll(pattern)) names.add(m[1]);
    for (const m of text.matchAll(/const \{([^}]+)\} = process\.env/g)) {
      for (const name of m[1].split(",")) names.add(name.trim());
    }
  }
  return new Set([...names].filter((n) => !NOT_SERVER.has(n) && !n.startsWith("VITE_")));
}

const settingsRows = () => {
  const table = section(launch, "The server's settings on launch day");
  return new Map([...table.matchAll(/^\| ((?:`[A-Z][A-Z0-9_]+`(?:, )?)+) \| ([^|]+) \| ([^|]+) \|$/gm)].flatMap(([, names, value, who]) =>
    [...names.matchAll(/`([A-Z][A-Z0-9_]+)`/g)].map(([, name]) => [name, { value, who }] as const)));
};

describe("docs/LAUNCH.md, the server's settings on launch day", () => {
  it("lists every setting the server reads, and nothing it doesn't", () => {
    const listed = settingsRows();
    expect([...listed.keys()].sort()).toEqual([...settingsTheServerReads()].sort());
    for (const [name, row] of listed) expect(row.who.trim(), name).not.toBe("");
  });

  it("finds the settings read every way the code reads them", () => {
    const read = settingsTheServerReads();
    for (const name of ["APP_URL", "CAL_DEFAULT_ACCOUNT", "EMAIL_FROM", "GOOGLE_CLIENT_SECRET", "PORT", "WEEKLY_EMAIL"]) expect(read).toContain(name);
  });

  it("has SITE_PIN unset by step 4, the one line launch changes", () => {
    expect(settingsRows().get("SITE_PIN")?.value).toMatch(/^Unset: step 4 deletes the line\./);
    expect(section(launch, "4. Lift the PIN")).toContain("sed -i '/^SITE_PIN/d' /etc/twc-natasa/app.env");
  });

  it("says what a production start refuses, as checkProductionEnv does", () => {
    const base = { NODE_ENV: "production", APP_URL: "https://new.thewomenscollective.club", CF_EMAIL_ACCOUNT_ID: "a", [["CF", "EMAIL", "API", "TOKEN"].join("_")]: "b" };
    const quiet = () => {};
    expect(() => checkProductionEnv(base, quiet)).not.toThrow();
    expect(settingsRows().get("MEMBERSHIP_STRIPE_API_URL")?.value).toContain("the start refuses it");
    expect(() => checkProductionEnv({ ...base, MEMBERSHIP_STRIPE_API_URL: "http://127.0.0.1:12111" }, quiet)).toThrow();
    expect(settingsRows().get("PAYMENTS_ENABLED")?.value).toContain("the start refuses without the two values below");
    expect(() => checkProductionEnv({ ...base, PAYMENTS_ENABLED: "true" }, quiet)).toThrow(/MEMBERSHIP_STRIPE_SECRET_KEY/);
  });
});

// The apex block live today ("Coming soon only", 2026-11-29): / and /constellations/ are pages, any file of
// deploy/apex-coming-soon is served, the old portraits answer 404, and every other address forwards to / with a 302.
function comingSoon(path: string): { status: number; location?: string } {
  const p = path.split("?")[0];
  if (p === "/index.html") return { status: 302, location: "/" };
  if (p === "/constellations") return { status: 302, location: "/constellations/" };
  if (p === "/assets/img/directory" || p.startsWith("/assets/img/directory/")) return { status: 404 };
  if (p === "/" || p === "/constellations/") return { status: 200 };
  if (existsSync(join("deploy/apex-coming-soon", p)) && statSync(join("deploy/apex-coming-soon", p)).isFile()) return { status: 200 };
  return { status: 302, location: "/" };
}

describe("docs/LAUNCH.md, the smoke check", () => {
  it("names how many apex rows fail while the apex is the coming-soon page", () => {
    const apex = checks(readFileSync("migration/redirects.md", "utf8")).filter((c) => c.host === "thewomenscollective.club");
    const failing = apex.filter((c) => {
      const got = comingSoon(c.path);
      return got.status !== c.status || (c.location !== undefined && got.location !== c.location);
    }).length;
    const counts = [...launch.matchAll(/(?:fails its|only its) (\d+) (?:apex )?rows/g)].map((m) => Number(m[1]));
    expect(counts.length).toBeGreaterThan(0);
    for (const n of counts) expect(n).toBe(failing);
  });
});

describe("docs/LAUNCH.md, step 4's headers", () => {
  it("expects the app's own Permissions-Policy and HSTS", () => {
    const step = flat(section(launch, "3. Caddy") + section(launch, "4. Lift the PIN"));
    expect(step).toContain(SECURITY_HEADERS["Permissions-Policy"]);
    expect(step).toContain(`strict-transport-security: ${SECURITY_HEADERS["Strict-Transport-Security"]}`);
  });

  it("quotes the start's refusal while demo members remain", () => {
    const quoted = section(launch, "4. Lift the PIN").match(/fails with `([^`]+)`/)?.[1];
    expect(quoted).toBeTruthy();
    expect(readFileSync("src/server/demo-seed.ts", "utf8")).toContain(quoted!);
  });
});

describe("docs/LAUNCH.md, step 6's outbox", () => {
  it("watches every status a row waits in", () => {
    const schema = readFileSync("db/migrations/0041_outbox_unsubscribe.sql", "utf8");
    const all = schema.match(/status text not null default 'pending' check \(status in \(([^)]+)\)\)/)![1].match(/'(\w+)'/g)!.map((s) => s.slice(1, -1));
    const claimed = schema.match(/check \(\(status in \(([^)]+)\)\) = \(claimed_at is not null\)\)/)![1].match(/'(\w+)'/g)!.map((s) => s.slice(1, -1));
    const finished = ["sent", "failed", "capped"];
    const waiting = all.filter((s) => !claimed.includes(s) && !finished.includes(s));
    expect(waiting.sort()).toEqual(["erase_queued", "pending", "queued"]);
    const line = section(launch, "6. The first hour").split("\n").find((l) => l.includes("from outbox group by status"))!;
    for (const status of [...waiting, ...finished.filter((s) => s !== "sent")]) expect(line, status).toContain(`\`${status}\``);
  });
});

describe("docs/LAUNCH.md, the live check", () => {
  const live = flat(section(launch, "After every deploy: the live check"));

  it("names every setting the script reads", () => {
    const core = readFileSync("scripts/live-check-core.ts", "utf8");
    const read = new Set([...core.matchAll(/\benv\.([A-Z][A-Z0-9_]+)|pair\("([A-Z_]+)", "([A-Z_]+)"\)/g)].flatMap((m) => m.slice(1).filter(Boolean)));
    expect(read.size).toBe(8);
    for (const name of read) expect(live, name).toContain(name);
  });

  it("names the PIN cookie, the zip and the access kinds the script uses", () => {
    expect(live).toContain(`PIN_COOKIE_NAME=${PIN_COOKIE}`);
    expect(live).toContain(`zip ${ZIP.zip} finds ${ZIP.constellation}`);
    expect(live).toContain(`(${ACCESS_CHECKS.map((a) => a.kind).join(", ")})`);
  });
});

// Each outside origin a production page may load or frame, by the service the privacy policy must name.
const SERVICES: Record<string, string> = { "https://tiles.openfreemap.org": "OpenFreeMap", "https://luma.com": "Luma" };

describe("docs/LEGAL-PAGES-REQUIRED.md", () => {
  it("names the service behind every outside origin a production page uses", () => {
    const origins = new Set(contentSecurityPolicy({ doop: false }).match(/https:\/\/[^\s;]+/g));
    expect(origins.size).toBeGreaterThan(0);
    for (const origin of origins) {
      expect(SERVICES[origin], `${origin}: add the service to docs/LEGAL-PAGES-REQUIRED.md and here`).toBeTruthy();
      expect(legal).toContain(`**${SERVICES[origin]}**`);
    }
  });

  it("gives the ticket buyer's and the view counts' retention as the code keeps them", () => {
    expect(legal).toContain(`drops them ${TICKET_KEEP_DAYS} days after it ends (\`TICKET_KEEP_DAYS\``);
    expect(legal).toContain(`kept ${STATS_DAYS} days (\`STATS_DAYS\``);
  });

  it("names every outside party and kind of data added since the drafts", () => {
    for (const name of ["**Stripe**", "**Anthropic**", "**Beehiiv**", "**Cloudflare**", "**Guests a member invites**", "**The lead form**", "**Profile view counts**", "**Browser push**"]) {
      expect(legal).toContain(name);
    }
  });
});
