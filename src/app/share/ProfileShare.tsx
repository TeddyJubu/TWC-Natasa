import * as React from "react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@ui-sdk/react/dialog";
import { cn, encodeQr, qrPath } from "@/index";
import { mainButton, ring, secondaryButton } from "@/app/layout/app-classes";
import { captionFontFaces, download, profileUrl, qrPng, qrSvg, starLabel } from "./qr-image";

export interface ProfileShareProps {
  /** Her name as the card shows it. */
  name: string;
  /** Her catalogue number, shown as "Star #N"; left out when she has none. */
  catalogueNumber?: number;
  /** Her profile's slug: the link is /members/<slug> on the site's own origin. */
  slug: string;
  /** Classes for the Share button. */
  className?: string;
}

/**
 * Share on a profile (Nataša's Lexicon spec, §3 and §5.8): a button that opens her link to copy (or hand to the
 * device's own share sheet) and its QR code, drawn here as SVG, with her name and "Star #N" under it in the card's type,
 * to save as SVG or PNG for a business card or a name tag. The page stays members-only and the dialog says so.
 * @example <ProfileShare name={card.name} catalogueNumber={card.catalogueNumber} slug={card.slug} />
 */
export function ProfileShare({ name, catalogueNumber, slug, className }: ProfileShareProps) {
  return (
    <Dialog>
      <DialogTrigger className={cn(secondaryButton, className)}>
        <svg viewBox="0 0 24 24" aria-hidden className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M12 3v12M7 8l5-5 5 5" />
        </svg>
        Share
      </DialogTrigger>
      <DialogContent className="fixed inset-0 m-auto h-fit max-h-[calc(100dvh-32px)] w-[min(460px,calc(100vw-32px))] overflow-y-auto rounded-air-card bg-air-paper p-6 text-left font-sans text-air-navy shadow-air-menu backdrop:bg-black/50">
        <ShareBody name={name} catalogueNumber={catalogueNumber} slug={slug} />
      </DialogContent>
    </Dialog>
  );
}

function ShareBody({ name, catalogueNumber, slug }: ProfileShareProps) {
  const url = React.useMemo(() => profileUrl(slug), [slug]);
  const code = React.useMemo(() => encodeQr(url), [url]);
  const star = starLabel(catalogueNumber);
  const [status, setStatus] = React.useState("");
  const field = React.useRef<HTMLInputElement>(null);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const file = `${slug}-qr`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setStatus("Link copied.");
    } catch {
      field.current?.select();
      setStatus("Couldn't copy it here: the link is selected, so copy it yourself.");
    }
  };
  const saveSvg = async () => {
    const svg = qrSvg(url, name, catalogueNumber, await captionFontFaces());
    download(new Blob([svg], { type: "image/svg+xml" }), `${file}.svg`);
    setStatus("QR code saved as SVG.");
  };
  const savePng = async () => {
    const png = await qrPng(url, name, catalogueNumber);
    if (!png) { setStatus("This browser can't make the PNG: save the SVG instead."); return; }
    download(png, `${file}.png`);
    setStatus("QR code saved as PNG.");
  };
  const share = () => navigator.share({ title: `${name}, The Women’s Collective`, url }).catch(() => undefined);

  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <DialogTitle className="font-display text-2xl break-words">Share {name}’s profile</DialogTitle>
        <DialogClose aria-label="Close" className={cn("grid size-11 shrink-0 place-items-center rounded-full border border-air-line text-air-navy", ring)}>
          <svg viewBox="0 0 24 24" aria-hidden className="size-5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </DialogClose>
      </div>
      <DialogDescription className="mt-2 text-[15px]/[1.5] text-air-muted">
        Only signed-in members can open her page: anyone else who follows the link is told the page isn’t there.
      </DialogDescription>

      <figure className="mx-auto mt-5 w-[min(260px,100%)] bg-white p-3 text-center shadow-[inset_0_0_0_1px_var(--bl-air-line)]">
        <svg viewBox={`0 0 ${code.size + 8} ${code.size + 8}`} role="img" aria-label={`QR code for ${url}`} className="block h-auto w-full" shapeRendering="crispEdges">
          <rect width={code.size + 8} height={code.size + 8} fill="#ffffff" />
          <path d={qrPath(code)} fill="#000000" />
        </svg>
        <figcaption className="mt-1 text-[#151414]">
          <span className="block font-serif text-[29px]/[1.02] italic tracking-[-0.01em] break-words">{name}</span>
          {star && <span className="mt-1.5 block font-plex text-xs font-medium uppercase tracking-[0.1em]">{star}</span>}
        </figcaption>
      </figure>

      <label className="mt-5 block text-sm font-semibold" htmlFor="profile-share-link">Profile link</label>
      <div className="mt-1.5 flex gap-2">
        <input id="profile-share-link" ref={field} readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="twc-input min-w-0 flex-1 font-plex text-[13px]" />
        <button type="button" onClick={copy} className={mainButton}>Copy link</button>
      </div>
      <div className="mt-4 flex flex-wrap gap-2.5">
        <button type="button" onClick={saveSvg} className={secondaryButton}>Download SVG</button>
        <button type="button" onClick={savePng} className={secondaryButton}>Download PNG</button>
        {canShare && <button type="button" onClick={share} className={secondaryButton}>Share via…</button>}
      </div>
      <p role="status" aria-live="polite" className="mt-3 min-h-5 text-sm text-air-muted">{status}</p>
    </>
  );
}
