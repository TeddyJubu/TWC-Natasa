import { notFound } from "@tanstack/react-router";

/** The showcase is a preview (audit A-54, owner's answer, 2026-12-05): a production build answers 404 on its pages. */
export function previewOnly(production: boolean = import.meta.env.PROD) {
  if (production) throw notFound();
}
