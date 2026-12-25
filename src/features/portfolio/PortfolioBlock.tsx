// Portfolio on "My profile" (/account; the canvas's Portfolio block): her own photos, Add a photo and Remove. Nothing
// stands in for a photo she hasn't added.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { newAttempt } from "@/app/api";
import { askConfirm } from "@/app/layout/confirm";
import { errorMessage } from "@/features/account/helpers";
import { Button, Dialog, DialogClose, DialogPresence, Field, FileDrop, FileRow, FormAlert, Icon, Input, QueryGate } from "@/ui";
import { PORTFOLIO_ALT_MAX, PORTFOLIO_MAX } from "./portfolio";
import { PortfolioGallery } from "./PortfolioGallery";
import { ownPortfolioQuery, useAddPortfolioPhoto, useRemovePortfolioPhoto, type OwnPortfolio } from "./queries";

export function PortfolioBlock({ userId }: { userId: string }) {
  const state = useQuery(ownPortfolioQuery(userId));
  return <QueryGate query={state} what="your portfolio">{(own) => <Photos userId={userId} own={own} />}</QueryGate>;
}

function Photos({ userId, own }: { userId: string; own: OwnPortfolio }) {
  const [adding, setAdding] = React.useState(false);
  const add = React.useRef<HTMLButtonElement>(null);
  const remove = useRemovePortfolioPhoto(userId);
  const room = PORTFOLIO_MAX - own.photos.length;
  return (
    <>
      {own.photos.length > 0
        ? (
          <PortfolioGallery
            photos={own.photos} label="Your portfolio" removing={remove.isPending ? remove.variables : undefined}
            onRemove={(p) => void askConfirm(`Remove “${p.alt}” from your portfolio?`, "Remove", true)
              .then((yes) => { if (yes) remove.mutate(p.id, { onSuccess: () => (add.current ?? document.getElementById("main"))?.focus({ preventScroll: true }) }); })}
          />
        )
        : <p className="air-blk__quiet">No photos yet. Add a few of your own projects: they show here and on your page, to members.</p>}
      {remove.isError && <FormAlert className="mt-2">{errorMessage(remove.error)}</FormAlert>}
      <p className="air-blk__act">
        {!own.open ? <span className="air-blk__quiet">Only you see these now: a portfolio on your page comes with Member.</span> : room > 0
          ? <Button ref={add} variant="outline" size="compact" onClick={() => setAdding(true)}><Icon name="image" />Add a photo</Button>
          : <span className="air-blk__quiet">That’s all {PORTFOLIO_MAX}. Remove one to add another.</span>}
      </p>
      <DialogPresence when={adding}>{() => <AddPhoto userId={userId} onClose={() => setAdding(false)} />}</DialogPresence>
    </>
  );
}

function AddPhoto({ userId, onClose }: { userId: string; onClose: () => void }) {
  const upload = useAddPortfolioPhoto(userId);
  const [file, setFile] = React.useState<File | null>(null);
  const [alt, setAlt] = React.useState("");
  const [attempt] = React.useState(newAttempt);
  const [missing, setMissing] = React.useState(false);
  const src = React.useMemo(() => (file && typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : undefined), [file]);
  React.useEffect(() => () => { if (src) URL.revokeObjectURL(src); }, [src]);
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const words = alt.trim();
    if (!file || !words) return setMissing(true);
    upload.mutate({ file, alt: words, attempt }, { onSuccess: onClose });
  }
  return (
    <Dialog
      onClose={onClose} size="sm" title="Add a photo" description="Your own work: a project, a product, a room." busy={upload.isPending}
      error={upload.isError ? errorMessage(upload.error) : undefined} onSubmit={submit} noValidate
      footer={<><DialogClose>Cancel</DialogClose><Button type="submit" size="compact" busy={upload.isPending} busyLabel="Adding…">Add photo</Button></>}
    >
      <div className="grid gap-5">
        {file
          ? <FileRow name={file.name} bytes={file.size} src={src} state={upload.isPending ? "uploading" : "chosen"} onRemove={upload.isPending ? undefined : () => setFile(null)} />
          : (
            <FileDrop
              accept="image/jpeg,image/png,image/webp" aria-label="Choose a photo" hint="JPG, PNG or WebP, up to 5 MB" onFiles={([picked]) => { setFile(picked); upload.reset(); }}
              error={missing && "Choose a photo."}
            />
          )}
        <Field label="What does it show?" hint="Read out to members who can’t see it." error={missing && !alt.trim() && "Say what the photo shows."}>
          <Input value={alt} maxLength={PORTFOLIO_ALT_MAX} placeholder="e.g. A white kitchen with a marble backsplash" onChange={(e) => setAlt(e.currentTarget.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
