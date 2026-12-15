import { DialogClose, DialogFrame, DialogShell } from "@/ui";
import { confirmQuestion, type ConfirmQuestion } from "./confirm";

/**
 * The one confirm dialog of the signed-in shells (`askConfirm`), on the library's sheet. Focus starts on the safe answer
 * (Cancel, or the question's own `cancel` word).
 */
export function ConfirmHost() {
  return (
    <DialogShell<ConfirmQuestion> alert size="sm" controller={confirmQuestion.controller}>
      {(q) => q && (
        <DialogFrame
          title={q.title} description={q.body || undefined}
          footer={(
            <>
              <DialogClose>{q.cancel ?? "Cancel"}</DialogClose>
              <DialogClose value="confirm" variant={q.danger ? "danger" : "primary"}>{q.label}</DialogClose>
            </>
          )}
        />
      )}
    </DialogShell>
  );
}
