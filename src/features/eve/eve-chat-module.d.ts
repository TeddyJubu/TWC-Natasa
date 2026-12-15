// The lazy chat, as the main typecheck sees it. Its real types are checked by tsconfig.eve.json.
declare module "@eve-chat" {
  import type { ComponentType, Ref } from "react";
  import type { Proposal } from "@/features/eve/ProposalCard";
  const EveChat: ComponentType<{ open?: boolean; onClose: () => void }>;
  export default EveChat;

  /** A passing line under the conversation; `url` is a one-time link, shown only here and only once. */
  export type ChatNotice = { text: string; url?: string; error?: boolean };
  /** A change she can still undo, until `until`. */
  export type ChatUndo = { id: string; label: string; text: string; until: number };
  /** One line of the conversation, as OpenUI's thread holds it. */
  export type ChatMessage = { id: string; role: "user" | "assistant" | "system" | "tool"; content: unknown; name?: string };
  /** The chat as drawn, with no reads and no writes: the workbench draws it alone. */
  export const ChatView: ComponentType<{
    messages: ChatMessage[]; isRunning: boolean; threadError?: { message: string } | null; proposals: Proposal[]; busyId: string | null;
    notice: ChatNotice | null; undos: ChatUndo[]; draft: string; setDraft: (draft: string) => void;
    onSend: (text: string) => void; onStop: () => void; onClose: () => void;
    onDecide: (proposal: Proposal, decision: "confirm" | "cancel") => void; onUndo: (done: ChatUndo) => void;
    logRef?: Ref<HTMLDivElement>; inputRef?: Ref<HTMLTextAreaElement>;
  }>;
}
