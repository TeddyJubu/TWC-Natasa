// Where the Cal contract suite runs (audit O-17): a sandbox Cal named by CAL_CONTRACT_* settings, never the club's own.
// The suite writes events, RSVPs and cancellations, and Cal emails its host for each, so the live Cal is refused by
// host name and by address, whatever the settings say: a run pointed at it fails rather than skipping, so a wrong setting
// never looks like a pass.

export type ContractTarget = { apiUrl: string; webUrl: string; apiKey: string };

/** The live Cal's addresses: its public host, and the private gateway ports the app reaches it on. */
const LIVE = [/(^|\.)thewomenscollective\.club$/i];
const LIVE_PORTS = new Set(["172.18.0.1:3180", "172.18.0.1:3181"]);

/** The sandbox named by `env`; why there is none when the settings are unset (`skip`); or why the ones given are refused
 * (`refuse`: not an address, or the live Cal). */
export function contractTarget(env: Record<string, string | undefined>): ContractTarget | { skip: string } | { refuse: string } {
  const apiUrl = env.CAL_CONTRACT_API_URL ?? "";
  const webUrl = env.CAL_CONTRACT_WEB_URL ?? "";
  const apiKey = env.CAL_CONTRACT_API_KEY ?? "";
  if (!apiUrl || !webUrl || !apiKey) return { skip: "set CAL_CONTRACT_API_URL, CAL_CONTRACT_WEB_URL and CAL_CONTRACT_API_KEY to a sandbox Cal" };
  for (const raw of [apiUrl, webUrl]) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return { refuse: `${raw} is not an address` };
    }
    // `cal.example.` (a trailing dot) names the same host as `cal.example`.
    const hostname = url.hostname.replace(/\.+$/, "");
    if (LIVE.some((host) => host.test(hostname)) || LIVE_PORTS.has(url.host)) return { refuse: `${url.host} is the live Cal; the contract runs only against a sandbox` };
  }
  return { apiUrl: apiUrl.replace(/\/+$/, ""), webUrl: webUrl.replace(/\/+$/, ""), apiKey };
}
