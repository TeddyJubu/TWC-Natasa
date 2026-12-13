// Dev only: writes src/server/email-logo-constellations.ts, the club's email logo with its three stars in each
// constellation's colour (TWCN-27), from the club's logo (email-logo.ts) and the colours in src/features/mail/senders.ts:
// `npx tsx scripts/email-logos.ts`. Run it again when either changes; email-logo.test.ts fails until you do.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { constellationLogoModule } from "../src/test/email-logo-paint";

const out = resolve(import.meta.dirname, "../src/server/email-logo-constellations.ts");
writeFileSync(out, constellationLogoModule());
console.info(`wrote ${out}`);
