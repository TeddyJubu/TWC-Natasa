// Newsfeed server functions. Each handler lazy-imports feed.server.ts (kept out of the client bundle) and runs it
// through serve(); social.server.ts is what she does with a post besides writing one. The domain code checks membership and validates the input. New posts go to POST /api/feed.
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;
/** Which list: a filter, whose posts, what she searches for, or one member's posts by her number. */
type FeedList = { filter: string; scope?: string; q?: string; by?: number };

export const feedFn = createServerFn()
  .validator(pass<FeedList & { cursor: string | null }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./feed.server")]);
    return serve((c) => f.feed(c, data));
  });

export const feedPostFn = createServerFn()
  .validator(pass<{ id: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./feed.server")]);
    return serve((c) => f.feedPost(c, data));
  });

/** A post anyone with its link may read (/posts/<id>), or null. Open past the PIN (pin-open.ts): it asks no session and answers only what its writer made public. */
export const publicPostFn = createServerFn()
  .validator(pass<{ id: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./feed.server")]);
    return serve((c) => f.publicPost(c, data));
  });

export const setAudienceFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; audience: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./social.server")]);
    return serve((c) => f.setAudience(c, data));
  });

export const loveFn = createServerFn({ method: "POST" })
  .validator(pass<{ postId: string; on: boolean }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./feed.server")]);
    return serve((c) => f.love(c, data));
  });

export const replyFn = createServerFn({ method: "POST" })
  .validator(pass<{ postId: string; body: string; mentions?: number[]; attempt?: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./feed.server")]);
    return serve((c) => f.reply(c, data));
  });

export const deletePostFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./feed.server")]);
    return serve((c) => f.deletePost(c, data));
  });

export const deleteReplyFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./feed.server")]);
    return serve((c) => f.deleteReply(c, data));
  });

/** What came into a list since it was read (`top`): how many posts, and a few faces. */
export const feedNewsFn = createServerFn()
  .validator(pass<FeedList & { top: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./feed.server")]);
    return serve((c) => f.feedNews(c, data));
  });

export const repostFn = createServerFn({ method: "POST" })
  .validator(pass<{ postId: string; on: boolean }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./social.server")]);
    return serve((c) => f.repost(c, data));
  });

export const savePostFn = createServerFn({ method: "POST" })
  .validator(pass<{ postId: string; on: boolean }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./social.server")]);
    return serve((c) => f.savePost(c, data));
  });

export const voteFn = createServerFn({ method: "POST" })
  .validator(pass<{ postId: string; choice: number }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./social.server")]);
    return serve((c) => f.vote(c, data));
  });

export const editPostFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; body: string; mentions: number[] }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./social.server")]);
    return serve((c) => f.editPost(c, data));
  });

export const loveReplyFn = createServerFn({ method: "POST" })
  .validator(pass<{ replyId: string; on: boolean }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./social.server")]);
    return serve((c) => f.loveReply(c, data));
  });

export const muteFn = createServerFn({ method: "POST" })
  .validator(pass<{ member: number; on: boolean }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./social.server")]);
    return serve((c) => f.mute(c, data));
  });

export const reportPostFn = createServerFn({ method: "POST" })
  .validator(pass<{ postId: string; reason: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./social.server")]);
    return serve((c) => f.reportPost(c, data));
  });

export const clearReportsFn = createServerFn({ method: "POST" })
  .validator(pass<{ postId: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./social.server")]);
    return serve((c) => f.clearReports(c, data));
  });

export const mentionableFn = createServerFn()
  .validator(pass<{ postId?: string; audience?: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./social.server")]);
    return serve((c) => f.mentionable(c, data));
  });
