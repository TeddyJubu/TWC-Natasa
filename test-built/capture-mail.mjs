// Loaded with --import by the built-server harness when a test reads the site's mail (`mail: true`): the app's calls to
// Cloudflare Email Sending are answered as sent, and each mail is appended to TEST_MAIL_FILE as one JSON line
// ({ to, subject, text }). Test-only: the app always names Cloudflare's real host, and nothing in the build reads
// TEST_MAIL_FILE.
import { appendFileSync } from "node:fs";

const SEND = /^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[^/]+\/email\/sending\/send$/;
const file = process.env.TEST_MAIL_FILE;
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!file || !SEND.test(url)) return real(input, init);
  const body = JSON.parse(typeof init?.body === "string" ? init.body : await new Request(input, init).text());
  for (const to of body.to) appendFileSync(file, `${JSON.stringify({ to, subject: body.subject, text: body.text })}\n`);
  return new Response(JSON.stringify({ success: true, result: {} }), { status: 200, headers: { "Content-Type": "application/json" } });
};
