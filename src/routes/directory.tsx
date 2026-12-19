// One address, two pages (owner's request, 2026-12-19): signed out, the visitor's directory in the site's own frame
// (VisitorDirectory); signed in, the members' page in the member frame (MemberDirectory), with its notice for someone not
// yet approved. Neither shows the other first:
// - the server draws the visitor's page, unless the request carries a session cookie; then it draws what every signed-in
//   page starts as, the member frame and a loading line, and the browser asks who she is, as `_authenticated` does. No
//   session is read on the server and no member is in either HTML (rosterQuery runs in the browser only);
// - in the browser the session is read before the page is drawn, and the page being left stays until it has answered.
// A session read that fails is the error page, never the visitor's page and never a trip to /auth.
import { createFileRoute, type ErrorComponentProps } from "@tanstack/react-router";
import { ErrorPage } from "@/app/layout/StatusPages";
import { MemberFrame } from "@/features/account/MemberFrame";
import { readSession } from "@/features/auth/session";
import { VisitorDirectory } from "@/features/directory/VisitorDirectory";

export const Route = createFileRoute("/directory")({
  ssr: async () => !(await import("@/server/session-cookie.server")).hasSessionCookie(),
  pendingComponent: MemberFrame, // a session cookie's first paint only:
  pendingMs: Infinity, // a visitor's slow click never flashes it
  beforeLoad: async ({ context }) => ({ user: import.meta.env.SSR ? null : await readSession(context.queryClient) }),
  // The members' page and its shell load only for someone signed in.
  loader: async ({ context }) => (context.user ? { Page: (await import("@/features/directory/MemberDirectory")).MemberDirectory } : null),
  head: ({ match }) => ({
    meta: [
      ...(match.context.user
        ? [{ title: "Members — The Women’s Collective" }, { name: "description", content: "The member directory: one card for every member across Brooklyn, Queens and Manhattan." }]
        : [{ title: "Directory — The Women’s Collective" }, { name: "description", content: "The women of The Women’s Collective, across Brooklyn, Queens and Manhattan, and how to be listed." }]),
      { name: "robots", content: "noindex" },
    ],
  }),
  errorComponent: DirectoryError,
  component: DirectoryPage,
});

/** Bare when the session read failed (the PIN may have refused it), as `_authenticated`'s is. */
function DirectoryError(props: ErrorComponentProps) {
  return <ErrorPage {...props} bare={Route.useRouteContext().user === undefined} />;
}

function DirectoryPage() {
  const { user } = Route.useRouteContext();
  const loaded = Route.useLoaderData();
  if (!user) return <VisitorDirectory />;
  // Signed in from another tab while the visitor's page was open: the frame, until her page's code is here.
  return loaded ? <loaded.Page user={user} /> : <MemberFrame />;
}
