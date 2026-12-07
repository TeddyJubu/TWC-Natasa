import { extractBearerToken, localDev, verifyJwtHmac, type AuthFn } from "eve/channels/auth";
import { eveChannel } from "eve/channels/eve";

// Only the app can reach Eve: it signs a five-minute token for the admin it has just checked. That admin's id (`sub`)
// becomes the conversation's principal, which is the identity Eve's tools act for when they call the app.
function appAdmin(): AuthFn<Request> {
  return async (request) => {
    const token = extractBearerToken(request.headers.get("authorization"));
    const result = await verifyJwtHmac(token, {
      algorithm: "HS256",
      issuer: "twc-app",
      audiences: ["twc-eve"],
      secret: process.env.EVE_SHARED_SECRET ?? "",
    });
    if (!result.ok || !token) return null;
    const { sub } = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) as { sub?: unknown };
    if (typeof sub !== "string" || !sub) return null;
    return { ...result.sessionAuth, authenticator: "twc-app", principalId: sub, principalType: "user" };
  };
}

// `eve eval` (eve/evals) runs on `eve dev`, whose loopback caller localDev() admits and nothing else does: `eve start`
// sets no dev flag, so in production every request still needs the app's token. Only that caller may stub tools.
const evalRunner = localDev();
export default eveChannel({
  auth: [appAdmin(), async (request) => {
    const caller = await evalRunner(request);
    return caller ? { ...caller, allowToolStubs: true } : null;
  }],
});
