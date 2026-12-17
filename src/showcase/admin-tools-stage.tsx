// Showcase only: the admin tools' specimens (mail, automations) on a query client that never reaches the server. Every
// read is the seeded data or nothing: its own `queryFn` is swapped for one that refuses, so a query that turns itself on
// (a member search) or is invalidated after a change reads nothing. Every write is answered by `answer` in place of its
// server function: a promise that never settles (busy), resolves with a fixture (sent) or rejects (failed). No server
// function, Gmail or mail service is ever called from here.
import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SPECIMEN_SENDS_NOTHING, type Seed } from "./Seeded";

/** How a specimen answers a change: what its server function would have said, given what was sent. */
export type Answer = (variables: unknown) => Promise<unknown>;
/** A change that is still on its way. */
export const HANG: Answer = () => new Promise(() => {});
/** A change that is refused, in a sentence the specimen chooses. */
export const REFUSE = (message: string): Answer => () => Promise.reject(Object.assign(new Error(message), { status: 400 }));
/** A change that works, answering `result`. */
export const ANSWER = (result: unknown): Answer => () => Promise.resolve(result);

const READS_NOTHING = () => Promise.reject(new Error("The specimen reads nothing."));

/** Every path to a query or a change takes its options through these two, so replacing them (rather than a cache's
 *  `build`, which an observer's later `setOptions` would undo) keeps the real server function out of reach. */
function stageClient(answer: Answer) {
  const qc = new QueryClient();
  const query = qc.defaultQueryOptions.bind(qc);
  const change = qc.defaultMutationOptions.bind(qc);
  qc.defaultQueryOptions = ((options: Parameters<typeof query>[0]) => ({
    ...query(options), enabled: false, queryFn: READS_NOTHING, retry: false, staleTime: Infinity, gcTime: Infinity, refetchOnWindowFocus: false, refetchInterval: false,
  })) as typeof qc.defaultQueryOptions;
  qc.defaultMutationOptions = ((options?: Parameters<typeof change>[0]) => ({
    ...change(options), mutationFn: (variables: unknown) => answer(variables), retry: false, networkMode: "always",
  })) as typeof qc.defaultMutationOptions;
  return qc;
}

export function Staged({ data, failed = [], answer = REFUSE(SPECIMEN_SENDS_NOTHING), fill, press, children }: {
  data: readonly Seed[];
  /** Reads that failed: their keys, drawn as the page draws a read the server refused. */
  failed?: readonly (readonly unknown[])[];
  answer?: Answer;
  /** Words typed into fields once they are drawn, by the field's id: what a press then sends. */
  fill?: Record<string, string>;
  /** The accessible name of a button to press once it is drawn, or a selector (`[data-node="x"]`): the state a press leads
   *  to (busy, sent, refused, a step picked). Several are pressed one after the other. */
  press?: string | readonly string[];
  children: React.ReactNode;
}) {
  const [client] = React.useState(() => {
    const qc = stageClient(answer);
    for (const [key, value] of data) qc.setQueryData(key, value);
    for (const key of failed) {
      qc.getQueryCache().build(qc, { queryKey: key }).setState({ status: "error", fetchStatus: "idle", error: new Error("We couldn’t reach the server just now."), errorUpdatedAt: Date.now() });
    }
    return qc;
  });
  const box = React.useRef<HTMLDivElement>(null);
  // Drawn a moment after the page, in the browser only: these are whole admin tools, so the rest of the workbench is
  // drawn first (a test that draws the whole page doesn't wait on forty of them), and they write times in the reader's
  // own zone, which the server can't know.
  const [here, setHere] = React.useState(false);
  React.useEffect(() => {
    const t = setTimeout(() => setHere(true), 0);
    return () => clearTimeout(t);
  }, []);
  // Once, when it is first drawn: the specimen is that moment, not a script that runs again.
  const once = React.useRef({ press, fill });
  React.useEffect(() => {
    const { press, fill } = once.current;
    if (!here || (!press && !fill)) return undefined;
    let pressing: ReturnType<typeof setTimeout> | undefined;
    const t = setTimeout(() => {
      const doc = box.current?.ownerDocument;
      for (const [id, words] of Object.entries(fill ?? {})) {
        const field = doc?.getElementById(id);
        if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) continue;
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, words);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
      if (!press) return;
      const [first, ...rest] = typeof press === "string" ? [press] : press;
      const pressOne = (press: string, rest: readonly string[]) => { pressing = setTimeout(() => {
        const button = press.startsWith("[") ? box.current?.querySelector<HTMLElement>(press) : [...(doc?.querySelectorAll<HTMLButtonElement>("button") ?? [])]
          .find((b) => (b.closest("[data-staged]") === box.current || b.closest("[role=dialog]")) && (b.getAttribute("aria-label") ?? b.textContent?.trim()) === press);
        button?.click();
        if (rest[0]) pressOne(rest[0], rest.slice(1));
      }, 60); };
      if (first) pressOne(first, rest);
    }, 80);
    return () => { clearTimeout(t); clearTimeout(pressing); };
  }, [here]);
  return <QueryClientProvider client={client}><div ref={box} data-staged="" className="contents">{here && children}</div></QueryClientProvider>;
}
