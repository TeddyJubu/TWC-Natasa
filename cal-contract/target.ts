// Where the Cal contract suite runs (audit O-17): a sandbox Cal named by CAL_CONTRACT_* settings, never the club's own.
// The suite writes events, RSVPs and cancellations, and Cal emails its host for each, so the live Cal is refused by
// host name and by address, whatever the settings say.

export type ContractTarget = { apiUrl: string; webUrl: string; apiKey: string };

/** The live Cal's addresses: its public host, and the private gateway ports the app reaches it on. */
const LIVE = [/(^|\.)thewomenscollective\.club$/i];
const LIVE_PORTS = new Set(["172.18.0.1:3180", "172.18.0.1:3181"]);

/** The sandbox named by `env`, or why there is none (unset, or the live Cal). */
export function contractTarget(env: Record<string, string | undefined>): ContractTarget | { skip: string } {
  const apiUrl = env.CAL_CONTRACT_API_URL ?? "";
  const webUrl = env.CAL_CONTRACT_WEB_URL ?? "";
  const apiKey = env.CAL_CONTRACT_API_KEY ?? "";
  if (!apiUrl || !webUrl || !apiKey) return { skip: "set CAL_CONTRACT_API_URL, CAL_CONTRACT_WEB_URL and CAL_CONTRACT_API_KEY to a sandbox Cal" };
  for (const raw of [apiUrl, webUrl]) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return { skip: `${raw} is not an address` };
    }
    if (LIVE.some((host) => host.test(url.hostname)) || LIVE_PORTS.has(url.host)) return { skip: `${url.host} is the live Cal; the contract runs only against a sandbox` };
  }
  return { apiUrl: apiUrl.replace(/\/+$/, ""), webUrl: webUrl.replace(/\/+$/, ""), apiKey };
}
