// The lazy chat, as the main typecheck sees it. Its real types are checked by tsconfig.eve.json.
declare module "@eve-chat" {
  import type { ComponentType, Ref } from "react";
  import type { Proposal } from "@/features/eve/ProposalCard";
  import type { BriefView } from "@/features/eve/TodayBrief";
  const EveChat: ComponentType<{ open?: boolean; onClose: () => void }>;
  export default EveChat;

  /** A passing line under the conversation. */
  export type ChatNotice = { text: string; error?: boolean };
  /** A one-time link, kept in this tab's memory alone until she dismisses it. */
  export type ChatLink = { id: string; label: string; url: string };
  /** A change she can still undo, as the server lists it. */
  export type ChatUndo = { id: string; label: string; text: string };
  /** One line of the conversation, as OpenUI's thread holds it. */
  export type ChatMessage = { id: string; role: "user" | "assistant" | "system" | "tool"; content: unknown; name?: string };
  /** One picture attached and not yet sent. */
  export type PendingUpload = { key: string; file?: File; kind?: "member-photo" | "event-cover" | "neighborhood-logo" | "event-flyer"; name: string; preview?: string; bytes?: number; upload?: { id: string; kind: "member-photo" | "event-cover" | "neighborhood-logo" | "event-flyer"; bytes: number; width: number; height: number }; busy: boolean; error?: string };
  /** The chat as drawn, with no reads and no writes: the workbench draws it alone. */
  export const ChatView: ComponentType<{
    messages: ChatMessage[]; isRunning: boolean; threadError?: { message: string } | null; proposals: Proposal[]; busyId: string | null;
    notice: ChatNotice | null; links?: ChatLink[]; undos: ChatUndo[]; unsavedPage?: string | null; draft: string; setDraft: (draft: string) => void;
    onSend: (text: string) => void; onStop: () => void; onClose: () => void;
    onDecide: (proposal: Proposal, decision: "confirm" | "cancel") => void; onUndo: (done: ChatUndo) => void; onDismissLink?: (link: ChatLink) => void;
    pending?: PendingUpload[];
    /** The "Today" brief the empty chat opens on, as `TodayBrief.tsx` draws it. */
    brief?: BriefView; onRetryBrief?: () => void;
    logRef?: Ref<HTMLDivElement>; inputRef?: Ref<HTMLTextAreaElement>;
  }>;
}
