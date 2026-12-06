// Start's default server entry, plus what server.mjs puts in front of everything, static assets included: the security
// headers, the canonical-path door, the private-preview PIN gate and the edge helpers (body limit, redirect, asset caching, gzip). Refuses to start without a usable BETTER_AUTH_SECRET, or in production without an https APP_URL, or with demo members left and no SITE_PIN.
import handler, { createServerEntry } from "@tanstack/react-start/server-entry";
import { authSecret, checkProductionEnv } from "@/server/secret";
import { getDb } from "@/server/db";
import { checkDemoBeforeLaunch } from "@/server/demo-seed";
import { startOutbox } from "@/server/outbox";

// Also in front of everything: the assistant's tools route answers this machine only.
export { hostOnly } from "@/server/host-only";
export { withSecurityHeaders } from "@/app/security-headers";
export { canonicalPath } from "@/server/canonical";
export { pinGate } from "@/server/site-pin";
export { MAX_BODY, bodyLimit, compressResponse, tooLargeResponse, withBodyLimit, renamedPageRedirect, trailingSlashRedirect, withAssetCaching, withTextCharset } from "@/server/edge";

// Fail at startup, not on the first sign-in.
authSecret();
checkProductionEnv();
checkDemoBeforeLaunch(getDb());
// The one outbox worker of this process (audit section 4.4): what is due goes out, a restart's unfinished send is taken back.
startOutbox(getDb());

export default createServerEntry({ fetch: (request) => handler.fetch(request) });
