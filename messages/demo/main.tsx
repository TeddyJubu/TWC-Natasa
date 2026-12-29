// The messages demo's page: a short home that says these are made-up members and lets you choose who you are, that same
// MessagesPage as that member, and the two of them side by side so one person can watch a message arrive live.
import * as React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ConfirmHost } from "@/app/layout/ConfirmHost";
import { queryDefaults } from "@/app/query-defaults";
import { MessagesPage } from "@/features/messages/MessagesPage";
import { Button, buttonClass, FilterPills, Heading, LoadError, Loading } from "@/ui";
import { demoPeople, demoSite, resetDemo, type DemoPerson } from "./demo-site";
import "./demo.css";

const params = new URLSearchParams(location.search);
const go = (next: Record<string, string | null>) => {
  const q = new URLSearchParams(location.search);
  for (const [k, v] of Object.entries(next)) { if (v === null) q.delete(k); else q.set(k, v); }
  location.assign(`${location.pathname}?${q}`);
};
const link = (q: Record<string, string>) => `?${new URLSearchParams(q)}`;

function usePeople() {
  const [state, setState] = React.useState<{ people?: DemoPerson[]; error?: unknown }>({});
  const load = React.useCallback(() => { setState({}); demoPeople().then((people) => setState({ people }), (error: unknown) => setState({ error })); }, []);
  React.useEffect(load, [load]);
  return { ...state, load };
}

function Shell({ children, frame }: { children: React.ReactNode; frame?: boolean }) {
  return (
    <div className="app-ground air" style={{ minHeight: "100dvh" }}>
      {!frame && (
        <header className="demo-bar">
          <span className="demo-mark">The Women’s Collective · Messages demo</span>
          <a className="twc-link" href="./">Choose who you are</a>
          <Button size="compact" variant="outline" onClick={() => void resetDemo().then(() => location.reload())}>Start over</Button>
        </header>
      )}
      {children}
    </div>
  );
}

function Home() {
  const { people, error, load } = usePeople();
  return (
    <Shell>
      <main id="main" tabIndex={-1} className="outline-none">
        <section className="twc-phd">
          <div>
            <span className="twc-eyebrow">Demo</span>
            <h1>Private messages, <i>made up</i></h1>
            <p className="twc-lede">These members are made up. Choose who you are, write to someone, and see how it feels. What you write is kept in the demo’s own database, where anyone with this address can read it, so write nothing private. “Start over” puts everything back.</p>
          </div>
        </section>
        <section className="air-sec">
          <Heading level={2} size="sm">Choose who you are</Heading>
          {error ? <LoadError message="We couldn’t load the demo members." error={error} onRetry={load} />
            : !people ? <Loading>Loading the demo members…</Loading>
            : <ul className="demo-who">{people.map((p) => <li key={p.id}><a href={link({ as: p.id })}><strong>{p.name}</strong><span>{p.area}</span></a></li>)}</ul>}
          <p className="mt-8"><a className={buttonClass({ variant: "outline" })} href={link({ both: "1" })}>See two members side by side</a></p>
          <p className="mt-3 max-w-prose text-sm">Two windows, two members: write in one and watch it arrive in the other.</p>
        </section>
      </main>
    </Shell>
  );
}

function Member({ as, frame }: { as: string; frame: boolean }) {
  const [client] = React.useState(() => new QueryClient({ defaultOptions: { queries: { ...queryDefaults.queries } } }));
  const [open, setOpen] = React.useState<string | undefined>(params.get("c") ?? undefined);
  const [to, setTo] = React.useState<number | undefined>(params.get("to") ? Number(params.get("to")) : undefined);
  const [note, setNote] = React.useState("");
  const { people } = usePeople();
  const site = React.useMemo(() => demoSite(as, (id) => setNote(`Report received (demo). On the real site, message number ${id} and your reason would go to the team’s contact inbox, and nothing else from your conversation. Nothing was sent from here.`)), [as]);
  const me = people?.find((p) => p.id === as);
  const onOpen = React.useCallback((id: string | null) => {
    setOpen(id ?? undefined); setTo(undefined);
    const q = new URLSearchParams(location.search);
    q.delete("to"); if (id) q.set("c", id); else q.delete("c");
    history.replaceState(null, "", `${location.pathname}?${q}`);
  }, []);
  // A profile isn't part of the demo: say so, rather than leaving for a page that isn't here.
  React.useEffect(() => {
    const click = (e: MouseEvent) => {
      const a = (e.target as Element).closest<HTMLAnchorElement>('a[href^="/members/"]');
      if (!a) return;
      e.preventDefault();
      setNote("A member’s profile would open here. It isn’t part of the demo.");
    };
    document.addEventListener("click", click);
    return () => document.removeEventListener("click", click);
  }, []);
  return (
    <QueryClientProvider client={client}>
      <Shell frame={frame}>
        <ConfirmHost />
        <main id="main" tabIndex={-1} className="outline-none">
          {frame ? <h1 className="sr-only">Messages as {me?.name ?? "a member"}</h1> : (
            <section className="twc-phd">
              <div>
                <span className="twc-eyebrow">You are {me?.name ?? "…"}{me?.area ? ` · ${me.area}` : ""}</span>
                <h1>Say <i>hello</i></h1>
              </div>
            </section>
          )}
          <p className="demo-note" role="status">{note}</p>
          <section className={frame ? "demo-frame" : "air-sec"}>
            <MessagesPage site={site} open={open} to={to} onOpen={onOpen} />
          </section>
        </main>
      </Shell>
    </QueryClientProvider>
  );
}

function SideBySide() {
  const { people, error, load } = usePeople();
  const a = params.get("a") ?? people?.[0]?.id ?? "", b = params.get("b") ?? people?.[1]?.id ?? "";
  const options = (people ?? []).map((p) => ({ value: p.id, label: p.name.split(" ")[0]! }));
  return (
    <Shell>
      <main id="main" tabIndex={-1} className="outline-none">
        <section className="twc-phd">
          <div>
            <span className="twc-eyebrow">Two members, side by side</span>
            <h1>Write here, <i>read there</i></h1>
            <p className="twc-lede">Each window is a different member. Write in one and the message arrives in the other as it would live.</p>
          </div>
        </section>
        {error ? <LoadError message="We couldn’t load the demo members." error={error} onRetry={load} /> : (
          <div className="demo-sides">
            {([[a, "a"], [b, "b"]] as const).map(([who, key]) => (
              <section key={key}>
                <h2>Window {key === "a" ? "one" : "two"}</h2>
                {people && <FilterPills<string> label={`Who is in window ${key === "a" ? "one" : "two"}`} size="xs" scrolls value={who} options={options} onChange={(v) => go({ [key]: v, a: key === "a" ? v : a, b: key === "b" ? v : b, both: "1" })} />}
                {who && <iframe title={`Messages as ${people?.find((p) => p.id === who)?.name ?? who}`} src={`./?${new URLSearchParams({ as: who, frame: "1" })}`} />}
              </section>
            ))}
          </div>
        )}
      </main>
    </Shell>
  );
}

const as = params.get("as");
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{params.has("both") ? <SideBySide /> : as ? <Member as={as} frame={params.has("frame")} /> : <Home />}</React.StrictMode>,
);
