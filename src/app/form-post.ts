// What a public form answers when the browser sent it itself: JavaScript off, or a press before the page had loaded.
// Every form posts (`method="post"`, form-post.test.ts), so her answers are never put in the address or the browser's
// history; no page takes a post, so here she is told it didn't send, instead of getting the empty form back as if it had.
import { createMiddleware } from "@tanstack/react-start";
import { PRIVATE_NO_STORE } from "./security-headers";

const CONTACT = "info@thewomenscollective.club";

/** A self-contained page, no scripts and no app files; nothing she sent is read, kept or repeated. */
const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>That didn’t send — The Women’s Collective</title>
<link rel="icon" href="/favicon.ico" sizes="48x48">
<style>
*{box-sizing:border-box;margin:0}
body{min-height:100vh;display:grid;place-items:center;padding:24px 16px;background:#fff;color:#111;font:17px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{width:min(520px,100%);padding:32px 28px;border:1.5px solid #111}
h1{font:800 34px/1.05 system-ui,-apple-system,"Segoe UI",sans-serif;letter-spacing:-.02em}
p{margin-top:14px}
a{color:inherit;text-underline-offset:3px}
</style>
</head>
<body>
<main>
<h1>That didn’t send.</h1>
<p>Nothing reached us, and nothing was saved. This form needs JavaScript, which is off in your browser or hadn’t finished loading.</p>
<p>Go back, turn it on or wait a moment for the page to load, and send it again. Or write to us at <a href="mailto:${CONTACT}">${CONTACT}</a>.</p>
</main>
</body>
</html>`;

/** True for a post to a page: anything the router serves outside /api, where every route that takes a body lives. */
export const isPagePost = ({ handlerType, pathname, method }: { handlerType: string; pathname: string; method: string }) =>
  handlerType === "router" && method.toUpperCase() === "POST" && !/^\/api(\/|$)/i.test(pathname);

/** Runs after the CSRF check, so another site's post is still a 403. */
export const formPostMiddleware = createMiddleware().server(({ request, pathname, handlerType, next }) =>
  isPagePost({ handlerType, pathname, method: request.method })
    ? new Response(PAGE, { status: 405, headers: { "Content-Type": "text/html; charset=utf-8", Allow: "GET, HEAD", "Cache-Control": PRIVATE_NO_STORE } })
    : next());
