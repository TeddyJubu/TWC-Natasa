import { notFound } from "@tanstack/react-router";
import { NOT_FOUND_TITLE } from "@/app/seo";

/** The showcase is a preview (audit A-54, owner's answer, 2026-12-05): a production build answers 404 on its pages. */
export function previewOnly(production: boolean = import.meta.env.PROD) {
  if (production) throw notFound();
}

type Meta = { title: string } | { name: string; content: string } | { property: string; content: string };

/** A showcase page's head, or, where it answers 404, the not-found page's own title, so the tab never names the showcase. */
export function previewHead(meta: Meta[], production: boolean = import.meta.env.PROD): { meta: Meta[] } {
  if (production) return { meta: [{ title: NOT_FOUND_TITLE }, { name: "robots", content: "noindex" }] };
  return { meta };
}
