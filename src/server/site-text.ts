// robots.txt, llms.txt and llms-full.txt, served on the site's own origin (APP_URL) at run time, not a host baked into
// static files (audit A-20). The texts live in ./site-text/, where `{{APP_URL}}` stands for the origin.
import robots from "./site-text/robots.txt?raw";
import llms from "./site-text/llms.txt?raw";
import llmsFull from "./site-text/llms-full.txt?raw";

export const ORIGIN_MARK = "{{APP_URL}}";
const TEXTS = { "robots.txt": robots, "llms.txt": llms, "llms-full.txt": llmsFull } as const;
export type SiteText = keyof typeof TEXTS;

/** One of the texts with the origin filled in, as written (a replacer, so no `$&` in it is read as a pattern). */
export const siteText = (name: SiteText, origin: string) => TEXTS[name].replaceAll(ORIGIN_MARK, () => origin);

/** The text as a response, cached for an hour like the sitemap. An APP_URL that is no http(s) origin leaves its
 *  addresses relative, never a guessed host (production refuses to start without an https one). */
export async function siteTextResponse(name: SiteText): Promise<Response> {
  const { appOrigin } = await import("./config");
  return new Response(siteText(name, appOrigin() ?? ""), {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
