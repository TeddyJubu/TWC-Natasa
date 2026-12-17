// One step opened from the Steps view: its settings over the page, an email's beside what she'll see, and Done. Nothing
// to confirm: each change is in the draft as it is made (Undo takes it back), and Save keeps it.
import { Dialog, DialogClose } from "@/ui";
import type { GraphNode, NodeKind } from "./graph";
import type { Choice } from "./edit";
import { EmailPreview } from "./EmailPreview";
import { StepFields } from "./StepFields";

const TITLE: Record<NodeKind, string> = { trigger: "How it starts", email: "Write the email", wait: "How long should it wait?", condition: "Ask a yes or no question" };
const ABOUT: Partial<Record<NodeKind, string>> = {
  email: "Write it like a note to a friend. You’ll see how it looks as you type.",
  wait: "Nothing happens until this time is over. Then the next step goes.",
  condition: "If the answer is yes, she gets the steps on the Yes side. If it’s no, the steps on the No side.",
};

export function StepDialog({ node, neighborhoods, onChange, onClose }: {
  node: GraphNode; neighborhoods: readonly Choice[] | null; onChange: (patch: Partial<GraphNode["config"]>, field: string) => void; onClose: () => void;
}) {
  const fields = <StepFields node={node} neighborhoods={neighborhoods} onChange={onChange} />;
  return (
    <Dialog size={node.kind === "email" ? "xl" : "md"} onClose={onClose} title={TITLE[node.kind]} description={ABOUT[node.kind]}
      finalFocus={`[data-step="${node.id}"] .aut-step-open`} footer={<DialogClose variant="primary">Done</DialogClose>}>
      {node.kind === "email"
        ? <div className="aut-write"><div className="flex min-w-0 flex-col gap-4">{fields}</div><EmailPreview subject={node.config.subject} body={node.config.body} /></div>
        : fields}
    </Dialog>
  );
}
