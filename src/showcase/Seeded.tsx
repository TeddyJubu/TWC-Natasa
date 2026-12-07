// Showcase only: a specimen that reads the server through TanStack Query gets its own client, seeded with demo data,
// that never fetches and sends nothing. Its queries are off (`enabled: false`), so a failed change's invalidation
// can't read the server either, and a mutation fails with "The specimen sends nothing." before it calls the server.
import * as React from "react";
import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";

export type Seed = readonly [readonly unknown[], unknown];

export const SPECIMEN_SENDS_NOTHING = "The specimen sends nothing.";

export function Seeded({ data, children }: { data: readonly Seed[]; children: React.ReactNode }) {
  const [client] = React.useState(() => {
    const qc = new QueryClient({
      defaultOptions: { queries: { enabled: false, staleTime: Infinity, gcTime: Infinity, retry: false, refetchOnWindowFocus: false } },
      mutationCache: new MutationCache({ onMutate: () => { throw new Error(SPECIMEN_SENDS_NOTHING); } }),
    });
    for (const [key, value] of data) qc.setQueryData(key, value);
    return qc;
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
