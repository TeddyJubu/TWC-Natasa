// Server-only: an erased account's conversations are erased at the messages service too (docs/agents/messages.md,
// "Privacy"): asked after the commit that removed her here, once, best effort and never failing the removal. When the
// service doesn't answer, the hourly comparison (sync.server.ts) finds her gone and has it done. Off, it does nothing.
import { messagesOn } from "@/server/config";
import { siteCall } from "./service.server";

/** Asks the service to erase every conversation she was in, both sides' words. Never throws; true when the service says it is done. */
export async function eraseAtService(userId: string): Promise<boolean> {
  if (!messagesOn() || !userId) return false;
  try {
    await siteCall("DELETE", `/internal/users/${encodeURIComponent(userId)}`);
    return true;
  } catch {
    // siteCall logged its one line (a status, never her id).
    return false;
  }
}

/** For a caller that can't wait for it (a sync hook, the end of a removal): started, and its answer is not read. */
export function eraseMessagesOf(userId: string): void {
  void eraseAtService(userId);
}
