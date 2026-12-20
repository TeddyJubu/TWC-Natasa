// The pieces every part of Home shares: a block under an ink rule, and one line of a list of figures. Look: home.css.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { cn } from "@/index";
import { Icon } from "@/ui";
import type { HomePage } from "./pages";

/** A link to one admin page, whatever its address. */
export function PageLink({ page, className, children }: { page: HomePage; className?: string; children: React.ReactNode }) {
  return page === "forms"
    ? <Link to="/admin/forms" className={className}>{children}</Link>
    : <Link to="/admin/$section" params={{ section: page }} className={className}>{children}</Link>;
}

/** A part of Home: an ink rule, a serif title, a line on it, and the page it comes from across from the title. */
export function Block({ id, title, note, more, className, children }: {
  id: string; title: string; note?: React.ReactNode; /** The page with the rest of it, and the link's words. */ more?: { page: HomePage; label: string };
  className?: string; children: React.ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={cn("ah-block", className)}>
      <header className="ah-head">
        <div className="min-w-0">
          <h2 id={`${id}-title`}>{title}</h2>
          {note && <p className="ah-note">{note}</p>}
        </div>
        {more && <PageLink page={more.page} className="ah-more twc-hit">{more.label}<Icon name="arrow-right" /></PageLink>}
      </header>
      {children}
    </section>
  );
}

/** One line of a list of figures: what it is, then its figure in the serif. With `page` the whole line leads there. */
export function Line({ label, note, value, tone, page }: {
  label: React.ReactNode; note?: React.ReactNode; value: React.ReactNode; /** Something an admin should look at. */ tone?: "warn"; page?: HomePage;
}) {
  const words = <span className="ah-line__words"><span>{label}</span>{note && <small>{note}</small>}</span>;
  const figure = <b className={cn("ah-line__value", tone === "warn" && "ah-line__value--warn")}>{value}</b>;
  return (
    <li className="ah-line">
      {page ? <PageLink page={page} className="ah-line__in">{words}{figure}</PageLink> : <div className="ah-line__in">{words}{figure}</div>}
    </li>
  );
}
