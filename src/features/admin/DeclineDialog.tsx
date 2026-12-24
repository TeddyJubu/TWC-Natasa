import { useQuery } from "@tanstack/react-query";
import { Button, Dialog, DialogClose } from "@/ui";
import { adminStandingsQuery } from "./queries";
import { DECLINE_SUBJECT, declineText } from "./decline-email";

/** Declining a member cancels her subscription at once and gives nothing back: said before, since Refund needs it live. */
function PaidNote({ id }: { id: string }) {
  const s = useQuery(adminStandingsQuery).data?.[id];
  if (!s?.payments || !s.subscription) return null;
  return (
    <p className="mb-4 text-sm/[1.55] text-ink">
      <b>She has a paid membership.</b> Declining her ends it now, with no refund.
      {s.subscription.refundableUntil != null && " To give her payment back, choose Keep as is and use Refund in her Details first."}
    </p>
  );
}

/**
 * The decline confirmation: shows the exact email and makes sending it a choice. An alert dialog; its first Close part
 * is the safe answer, so that is where focus lands, and Escape cancels.
 */
export function DeclineDialog({ subject, name, email, memberId, onDecline, onClose }: {
  /** Who the admin is deciding about; `name` is who the email greets. */
  subject: string; name: string; email: string | null;
  /** The member it ends, from All members: with a live subscription the dialog says what happens to her payment. */
  memberId?: string; onDecline: (sendEmail: boolean) => void; onClose: () => void;
}) {
  return (
    <Dialog
      alert onClose={onClose} title={<>Decline {subject}?</>}
      description="The email below goes out only if you choose to send it. Once sent, it can’t be taken back."
      footer={(
        <>
          <DialogClose>Keep as is</DialogClose>
          <Button variant="outline" size="compact" onClick={() => onDecline(false)}>Decline without email</Button>
          <Button size="compact" disabled={!email} onClick={() => onDecline(true)}>Decline and send email</Button>
        </>
      )}
    >
      {memberId && <PaidNote id={memberId} />}
      <div className="border border-air-rule p-4 text-sm/[1.55]">
        <dl className="flex flex-col gap-1 border-b border-air-rule pb-3">
          <div className="flex gap-2"><dt className="w-16 shrink-0 text-air-muted">To</dt><dd className="min-w-0 break-all">{email ?? "No email address on file"}</dd></div>
          <div className="flex gap-2"><dt className="w-16 shrink-0 text-air-muted">Subject</dt><dd className="min-w-0">{DECLINE_SUBJECT}</dd></div>
        </dl>
        <p className="mt-3 break-words whitespace-pre-wrap">{declineText(name, `${window.location.origin}/contact`).trim()}</p>
      </div>
    </Dialog>
  );
}
