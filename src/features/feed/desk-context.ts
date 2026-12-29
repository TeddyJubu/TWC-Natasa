// How a post reaches what the page opens over itself (desk.tsx).
import * as React from "react";
import type { FeedPost } from "./queries";

export type Desk = { say: (message: string, done?: boolean) => void; quote?: (post: FeedPost) => void; report?: (post: FeedPost) => void; look?: (post: FeedPost, at: number) => void; /** Who can see it, on her own post. */ audience?: (post: FeedPost) => void };
export const DeskContext = React.createContext<Desk>({ say: () => {} });
/** Without a FeedDesk round it (a specimen) a post has no Quote or Report, and its photos open as links. */
export const useDesk = () => React.useContext(DeskContext);
