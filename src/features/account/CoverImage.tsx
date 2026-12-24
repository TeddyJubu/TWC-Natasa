// The cover image of her page (owner's design, 2026-12-19): a wide photo across its top, behind her portrait. Chosen,
// changed and removed here, on the spot, like the portrait; until there is one the box shows where everything sits.
import { useRef } from "react";
import { initials } from "@/index";
import { FileButton, FormAlert, Img, TextButton } from "@/ui";
import { askConfirm } from "@/app/layout/confirm";
import { useRemoveCover, useUploadCover } from "@/features/members/mutations";
import { errorMessage } from "./helpers";

/** `shown={false}`: her page is closed on her plan, so the image can only be taken off. */
export function CoverImage({ userId, url, avatar, name, shown = true }: { userId: string; url?: string; avatar?: string; name: string; shown?: boolean }) {
  const upload = useUploadCover(userId);
  const remove = useRemoveCover(userId);
  const input = useRef<HTMLInputElement>(null);
  const busy = upload.isPending || remove.isPending;
  const drop = async () => {
    if (busy || !(await askConfirm("Remove your cover image? Your page goes back to its plain top.", "Remove", true))) return;
    upload.reset(); // an earlier pick's refusal isn't this one's
    remove.mutate(undefined, { onSuccess: () => input.current?.focus() });
  };
  const failed = upload.isError ? upload.error : remove.isError ? remove.error : null;
  return (
    <div className="me-cover">
      <p className="me-cover__head"><b>Cover image</b><span className="me-mono">1600 × 500 · wide</span></p>
      <div className="me-cover__box" data-set={!!url || undefined}>
        {url ? <Img src={url} alt="Your cover image" /> : <span aria-hidden className="me-cover__phone"><span className="me-mono">Phones show the middle</span></span>}
        {shown && <FileButton
          ref={input} variant={url ? "paper" : "primary"} icon="image" label={url ? "Change cover image" : "Add a cover image"} accept="image/jpeg,image/png,image/webp"
          busy={upload.isPending} busyLabel="Uploading…" disabled={remove.isPending} onFiles={([file]) => { remove.reset(); upload.mutate(file!); }}
        />}
        <span aria-hidden className="me-cover__face">{initials(name)}<Img src={avatar} alt="" /></span>
      </div>
      <div className="me-cover__foot">
        {url ? <TextButton look="tool" disabled={busy} aria-busy={remove.isPending || undefined} onClick={() => void drop()}>{remove.isPending ? "Removing…" : "Remove cover image"}</TextButton>
          : <span aria-hidden className="me-mono">Your portrait sits here</span>}
      </div>
      {failed && <FormAlert>{errorMessage(failed)}</FormAlert>}
      <p className="me-cover__note">{!shown ? "Your plan doesn’t include a full page, so members don’t see it there." : "Runs across the top of your page, behind your portrait. A wide photo of your work or your space reads best. JPG, PNG or WebP, 5 MB max."}</p>
    </div>
  );
}
