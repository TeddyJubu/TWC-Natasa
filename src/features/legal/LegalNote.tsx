// The one way a form or a checkout points at the legal pages: a sentence with links, never a statement that she agrees
// to anything (that wording is a lawyer's). Each opens in a new tab, so what she has typed stays.
import * as React from "react";
import { TextAnchor } from "@/ui";
import { LEGAL_PAGES, type LegalPath } from "./pages";

const name = (path: LegalPath) => LEGAL_PAGES.find((p) => p.to === path)!.label.toLowerCase();

export function LegalNote({ pages }: { pages: readonly LegalPath[] }) {
  return (
    <>
      See our{" "}
      {pages.map((path, i) => (
        <React.Fragment key={path}>
          {i > 0 && (i === pages.length - 1 ? " and " : ", ")}
          <TextAnchor href={path} newTab>{name(path)}</TextAnchor>
        </React.Fragment>
      ))}.
    </>
  );
}
