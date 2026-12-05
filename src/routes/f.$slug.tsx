import { createFileRoute, notFound, redirect, useNavigate } from "@tanstack/react-router";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { LoadFailedPage, StatusPage } from "@/app/layout/StatusPages";
import { loaded, loadFailed, loadedData } from "@/app/loader-outcome";
import { doopSyncScripts } from "@/app/doop-sync";
import { CustomForm } from "@/features/forms/CustomForm";
import { openFormFn } from "@/features/forms/fns";
import { paragraphs } from "@/features/forms/schema";

/**
 * /f/<slug>: a form made in the CRM (OPS-518: the apex's /f/* links land here). An old name 301s to the current one
 * (OPS-425), a closed form shows its closed words (OPS-241), and an unknown name is the site's 404.
 */
export const Route = createFileRoute("/f/$slug")({
  loader: ({ params }) => loaded(async () => {
    const form = await openFormFn({ data: { slug: params.slug } });
    if (!form) throw notFound();
    if (form.moved) throw redirect({ to: "/f/$slug", params: { slug: form.slug }, statusCode: 301 });
    return form;
  }),
  head: ({ loaderData }) => ({
    // ponytail: every form is noindex until the CRM's "listed" switch (and the /forms list, OPS-426) is rebuilt.
    meta: [{ title: `${loadFailed(loaderData) ? "That page didn’t load" : (loaderData?.name ?? "Page not found")} — The Women’s Collective` }, { name: "robots", content: "noindex" }],
    // Design sync, only in a VITE_DOOP_SYNC=true build (src/app/doop-sync.ts); the CSP allows its origin only then.
    scripts: doopSyncScripts(),
  }),
  component: FormRoute,
});

/** The page, or the line that says it couldn't load (audit A-44). */
function FormRoute() {
  return loadFailed(Route.useLoaderData()) ? <LoadFailedPage /> : <FormPage />;
}

function FormPage() {
  const form = loadedData(Route.useLoaderData());
  const navigate = useNavigate();
  if (form.closed) {
    const [first = "", ...rest] = paragraphs(form.closed);
    return (
      <StatusPage bare script="closed for now" tilt="-rotate-2" title={form.name} intro={first}>
        {rest.map((p, i) => <p key={i} className="max-w-[40ch] text-sb-muted">{p}</p>)}
      </StatusPage>
    );
  }
  return (
    <AppPage>
      <AppNav bare />
      <main id="main" tabIndex={-1} className="outline-none">
        <div className="twc-phd">
          <div className="twc-fhead">
            <span className="twc-eyebrow">The Women’s Collective</span>
            <h1 className="twc-display">{form.name}</h1>
            {paragraphs(form.intro).map((p, i) => <p key={i} className="twc-lede">{p}</p>)}
          </div>
        </div>
        <div className="twc-fbody">
          <CustomForm form={form} onSent={() => void navigate({ to: "/f/$slug/thanks", params: { slug: form.slug } })} />
        </div>
      </main>
      <AppFooter bare />
    </AppPage>
  );
}
