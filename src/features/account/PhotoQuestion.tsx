import { Button, FormAlert, Photo, Section, useToast } from "@/ui";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { useAnswerWaitingPhoto } from "@/features/members/mutations";
import { errorMessage } from "./helpers";

/**
 * "Is this you?" (owner's ask, 2026-12-17): the photo the club put up for her address before she had this account,
 * asked about until she answers. Yes makes it her portrait, no deletes it; nothing of it reaches her card before that.
 */
export function PhotoQuestion({ userId, path, src = `/media/avatars/${path}`, className }: { userId: string; path?: string; src?: string; className?: string }) {
  const answer = useAnswerWaitingPhoto(userId);
  const land = useFocusLanding();
  const { toast, toastNode } = useToast();
  const say = (mine: boolean) => {
    if (!path) return;
    answer.mutate({ path, mine }, {
      onSuccess: () => {
        toast(mine ? "It’s your portrait now" : "We deleted that photo");
        // The question goes with its answer: the portrait's own button, in the profile above or below it, is next.
        land(() => document.querySelector<HTMLElement>("#profile input[type=file]"));
      },
    });
  };
  const saying = answer.isPending ? answer.variables.mine : undefined;
  return (
    <>
      {path && (
        <Section id="your-photo" title="Is this you?" subtitle="The club has this photo for your email address. It isn’t on your profile until you say it’s you." className={className}>
          <div className="flex flex-col gap-5 pt-2 pb-6 sm:flex-row sm:items-start">
            <Photo key={path} src={src} alt="The photo the club has for you" className="aspect-4/5 w-40 shrink-0" />
            <div className="flex min-w-0 flex-col gap-4">
              <p className="max-w-prose text-[15px]">
                Say yes and it becomes your portrait, shown wherever your card is. Say no and we delete it from the site; you can add your own any time.
              </p>
              <div className="flex flex-wrap gap-3">
                <Button busy={saying === true} busyLabel="Saving…" disabled={saying === false} onClick={() => say(true)}>Yes, that’s me</Button>
                <Button variant="outline" busy={saying === false} busyLabel="Deleting…" disabled={saying === true} onClick={() => say(false)}>No, that’s not me</Button>
              </div>
              {answer.isError && <FormAlert>{errorMessage(answer.error)}</FormAlert>}
            </div>
          </div>
        </Section>
      )}
      {toastNode}
    </>
  );
}
