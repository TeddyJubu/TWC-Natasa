import * as React from "react";
import { Link } from "@tanstack/react-router";
import { Button, Container, Wordmark, cn } from "@/index";

export function Shell({ children }: { children: React.ReactNode }) {
  const [dark, setDark] = React.useState(false);
  React.useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    // Live pages have no toggle, so the showcase must not leave its dark theme behind.
    return () => document.documentElement.classList.remove("dark");
  }, [dark]);
  const links = [
    { to: "/", label: "Sample page" },
    { to: "/colors", label: "Colors" },
    { to: "/typography", label: "Typography" },
    { to: "/components", label: "Components" },
    { to: "/members", label: "Members" },
    { to: "/join", label: "Join form" },
  ] as const;
  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* As wide as its links, up to the screen; on a phone they wrap to a second line rather than run off its edge. */}
      <div className="fixed inset-x-3 bottom-4 z-50 flex items-center gap-1 overflow-x-auto rounded-full border border-line bg-canvas/90 p-1.5 shadow-soft backdrop-blur transition-[background-color,border-color,box-shadow] duration-300 max-sm:flex-wrap max-sm:justify-center max-sm:gap-x-0 max-sm:rounded-3xl sm:left-1/2 sm:right-auto sm:w-max sm:max-w-[calc(100vw-1.5rem)] sm:-translate-x-1/2">
        <Wordmark className="hidden shrink-0 px-3 text-xl sm:inline">TWC</Wordmark>
        {links.map((l) => (
          <Link key={l.to} to={l.to} className={cn("shrink-0 rounded-full px-3 py-1.5 text-sm max-sm:px-2 text-ink-muted transition-[transform,background-color,color] duration-300 ease-[var(--ease-snap)] hover:-translate-y-0.5 hover:bg-surface hover:text-ink active:translate-y-0 motion-reduce:transform-none")} activeProps={{ className: "bg-surface !text-ink" }} activeOptions={{ exact: true }}>
            {l.label}
          </Link>
        ))}
        <Button size="sm" variant="ink" className="shrink-0 rounded-full" onClick={() => setDark((d) => !d)} aria-label="Toggle dark theme">{dark ? "Light" : "Dark"}</Button>
      </div>
      <Container className="pb-32 pt-16">{children}</Container>
    </div>
  );
}

export function Specimen({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("motion-scroll-reveal flex flex-col gap-3", className)}>
      <div className="flex min-h-24 flex-wrap items-center gap-4 rounded-card border border-line p-6 transition-[border-color,box-shadow] duration-300 hover:border-ink/20 hover:shadow-soft">{children}</div>
      <code className="text-xs text-ink-muted">{label}</code>
    </div>
  );
}
