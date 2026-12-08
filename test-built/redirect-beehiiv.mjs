// Loaded with --import by the built-server harness when a test stands in for Beehiiv (test-built/beehiiv.test.ts):
// the app's calls to api.beehiiv.com go to the stand-in at TEST_BEEHIIV_ORIGIN instead. Test-only: the app itself
// always names Beehiiv's real host, and nothing in the build reads TEST_BEEHIIV_ORIGIN.
const BEEHIIV = "https://api.beehiiv.com/";
const to = process.env.TEST_BEEHIIV_ORIGIN;
const real = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!to || !url.startsWith(BEEHIIV)) return real(input, init);
  const target = `${to}/${url.slice(BEEHIIV.length)}`;
  return real(input instanceof Request ? new Request(target, input) : target, init);
};
