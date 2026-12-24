// What the browser fetches a server function with (registered in start.ts). Every answer of the app's own carries a
// content type that is never HTML; one that has none, or is a page, came from something in front of the app (the proxy's
// 502 while the server restarts), and Start would show it to her as it is, or as "Invariant failed". It becomes the
// refusal `postApi` makes of the same answer (audit A-25): a plain sentence, its status and that status's own code.
import { codeFor } from "@/server/errors";
import { Refusal } from "./refusal";

export const functionFetch: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  const type = response.headers.get("content-type") ?? "";
  if (type && !type.toLowerCase().includes("text/html")) return response;
  const status = response.ok ? 502 : response.status;
  throw new Refusal("Something went wrong. Please try again.", status, codeFor(status));
};
