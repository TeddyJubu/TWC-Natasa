// Serves a picture attached in Eve's chat to the proven admin who attached it alone, until its hour is up.
import { statSync } from "node:fs";
import type { DB } from "./db.ts";
import { isAdmin, type Actor } from "./guard.ts";
import { imageResponse, notFound } from "./media.ts";
import { serveableUpload } from "../features/eve/uploads.server.ts";

export function serveEveUpload(db: DB, actor: Actor, pathname: string): Response {
  if (!actor || !isAdmin(db, actor)) return notFound();
  const name = pathname.startsWith("/media/eve/") ? pathname.slice("/media/eve/".length) : "";
  const found = serveableUpload(name);
  if (!found || found.actorId !== actor.id) return notFound();
  const stat = statSync(found.file, { throwIfNoEntry: false });
  return (stat && imageResponse(found.file, stat, { "Cache-Control": "private, no-store" })) || notFound();
}
