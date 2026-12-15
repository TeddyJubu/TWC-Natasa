// Img and Photo: a picture that fades in once it has come, and steps aside for `fallback` when it can't. Look: photo.css.
import * as React from "react";
import { cn } from "@/index";

const never = () => () => {};

/**
 * Where a picture is. One drawn in the browser waits unseen and fades in as it lands; one already loaded, or in the
 * server's HTML, is simply there (so a first paint never waits for React). `failed` also hears a failure from before
 * React was there. `props` go on the `<img>`.
 */
function usePhoto(src: string | null | undefined) {
  const inBrowser = React.useSyncExternalStore(never, () => true, () => false);
  const [drawnHere] = React.useState(inBrowser);
  const [seen, setSeen] = React.useState<{ src: string; at: "there" | "arrived" | "failed" } | null>(null);
  const known = !!src && seen?.src === src;
  const at = known ? seen.at : drawnHere ? "waiting" : "there";
  const see = (next: "there" | "arrived" | "failed") => { if (src) setSeen({ src, at: next }); };
  return {
    failed: !src || at === "failed",
    props: {
      "data-photo": at,
      ref: (img: HTMLImageElement | null) => { if (img?.complete && !known) see(img.naturalWidth ? "there" : "failed"); },
      onLoad: () => { if (at === "waiting") see("arrived"); },
      onError: () => see("failed"),
    },
  };
}

export type ImgProps = Omit<React.ComponentProps<"img">, "src" | "ref" | "onLoad" | "onError"> & {
  src: string | null | undefined; alt: string;
  /** Shown instead when there is no picture, or it didn't come. */
  fallback?: React.ReactNode;
};

/** A bare picture; its frame is the page's. */
export function Img({ src, alt, className, fallback = null, ...rest }: ImgProps) {
  const { failed, props } = usePhoto(src);
  return failed ? <>{fallback}</> : <img {...rest} {...props} src={src!} alt={alt} className={cn("ui-img", className)} />;
}

/** The canvas's film photo: a stone mat, a grain that settles, a warm light leak under the pointer. `className` sizes the
 *  frame; `fallback` takes the place of all of it (without one the mat stays). */
export function Photo({ src, alt, className, fallback, ...rest }: ImgProps) {
  const { failed, props } = usePhoto(src);
  if (failed && fallback !== undefined) return <>{fallback}</>;
  return <div className={cn("twc-film", className)}>{!failed && <img {...rest} {...props} src={src!} alt={alt} className="ui-img" />}</div>;
}
