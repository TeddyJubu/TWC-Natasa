// Whether a member may donate yet. Asked only for a member or an admin, keyed by her id (the server reads the session).
import { queryOptions } from "@tanstack/react-query";
import { donationStateFn } from "./fns";
import type { DonationState } from "./donate";

export const donationStateQuery = (userId: string) =>
  queryOptions({ queryKey: ["donation", userId], queryFn: (): Promise<{ state: DonationState }> => donationStateFn() });
