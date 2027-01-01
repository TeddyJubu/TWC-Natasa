import { createFileRoute } from "@tanstack/react-router";
import { LegalPage } from "@/features/legal/LegalPage";
import { legalHead } from "@/features/legal/pages";

/** A legal page: its text is src/features/legal/content.ts (docs/LEGAL-PAGES-REQUIRED.md). */
export const Route = createFileRoute("/terms")({
  head: () => legalHead("/terms"),
  component: () => <LegalPage path="/terms" />,
});
