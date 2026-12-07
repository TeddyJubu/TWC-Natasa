import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { LoadFailedPage, StatusPage } from "@/app/layout/StatusPages";
import { loaded, loadFailed, loadedData } from "@/app/loader-outcome";
import { openFormFn } from "@/features/forms/fns";
import { paragraphs } from "@/features/forms/schema";

/** /f/<slug>/thanks: the form's own thank-you words (OPS-191), kept at the old address so links people hold still work. */
export const Route = createFileRoute("/f/$slug_/thanks")({
  loader: ({ params }) => loaded(async () => {
    const form = await openFormFn({ data: { slug: params.slug } });
    if (!form) throw notFound();
    if (form.moved) throw redirect({ to: "/f/$slug/thanks", params: { slug: form.slug }, statusCode: 301 });
    return { name: form.name, thanks: form.thanks };
  }),
  head: ({ loaderData }) => ({
    meta: [{ title: `Thank you — ${loadFailed(loaderData) ? "That page didn’t load" : (loaderData?.name ?? "Page not found")} — The Women’s Collective` }, { name: "robots", content: "noindex" }],
  }),
  component: ThanksRoute,
});

/** The page, or the line that says it couldn't load (audit A-44). */
function ThanksRoute() {
  return loadFailed(Route.useLoaderData()) ? <LoadFailedPage /> : <ThanksPage />;
}

function ThanksPage() {
  const { name, thanks } = loadedData(Route.useLoaderData());
  const [first = "", ...rest] = paragraphs(thanks);
  return (
    <StatusPage bare script="thank you" tilt="-rotate-2" title={name} intro={first}>
      {rest.map((p, i) => <p key={i} className="max-w-[40ch] text-sb-muted">{p}</p>)}
    </StatusPage>
  );
}
