// Who is signed in, asked the one way every guard asks it: `_authenticated`'s, and /directory's, which draws the visitor's
// page where the other sends her to /auth. Only the server's own answer, "nobody is signed in" (null), says so; a call that
// fails (offline, a server error, the preview PIN refusing it) rejects, for the route's error page.
// Through the cache: a hover or a click within 30 s asks nothing again; any auth event clears it (auth-events.ts).
// Not retried: the error page's Try again is the second question. Asked even offline, so the error page shows instead of
// a navigation that waits for the network.
import type { QueryClient } from "@tanstack/react-query";
import { sessionFn } from "./fns";

export const readSession = (queryClient: QueryClient) =>
  queryClient.fetchQuery({ queryKey: ["session"], queryFn: () => sessionFn(), retry: false, networkMode: "always" });
