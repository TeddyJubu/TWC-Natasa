import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { ErrorPage } from "@/app/layout/StatusPages";
import { sessionFn } from "@/features/auth/fns";
import { MemberFrame } from "@/features/account/MemberFrame";

declare module "@tanstack/history" {
  interface HistoryState {
    /** Set when this guard sends someone to /auth: the server found no session, so /auth must not send her back. */
    signedOut?: true;
  }
}

export const Route = createFileRoute("/_authenticated")({
  // Drawn in the browser only: the session decides everything on these pages, and no member's data goes into the HTML.
  ssr: false,
  // What the server's HTML draws instead, and the browser keeps until the session is known: the member frame and a
  // loading line, the same for everyone (UX audit GLB-01: it was a blank white page until the app had loaded).
  pendingComponent: MemberFrame,
  beforeLoad: async ({ context, location }) => {
    // Only the server's own answer, "nobody is signed in" (null), leads to sign-in. A call that fails (offline, a
    // server error, the preview PIN refusing it) rejects and shows the error page below: /auth would send a browser
    // that holds a session straight back here, and the two pages would loop.
    // Through the cache: a hover or a click within 30 s asks nothing again; any auth event clears it (auth-events.ts).
    // Not retried: the error page's Try again is the second question. Asked even offline, so the error page shows
    // instead of a navigation that waits for the network.
    const user = await context.queryClient.fetchQuery({ queryKey: ["session"], queryFn: () => sessionFn(), retry: false, networkMode: "always" });
    // With the page she was going to, where signing in takes her (audit A-51).
    if (!user) throw redirect({ to: "/auth", search: { next: location.href }, state: { signedOut: true } });
    return { user };
  },
  // Bare: the call may have failed because this browser has no PIN, and the full nav would draw the unpublished site.
  errorComponent: (props) => <ErrorPage {...props} bare />,
  component: () => <Outlet />,
});
