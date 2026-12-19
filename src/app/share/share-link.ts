// Sharing a page of this site: the phone's share sheet, else its address copied and said so in the page's one toast.
import { useToast } from "@/ui";

/**
 * `const { share, toastNode } = useShareLink()`: render `toastNode` once, then `share({ title, path, copied })`. `title`
 * goes to the share sheet, so it names no member; `copied` is what the toast says once the address is on the clipboard.
 */
export function useShareLink() {
  const { toast, toastNode } = useToast();
  const share = async ({ title, path, copied = "Link copied" }: { title: string; path: string; copied?: string }) => {
    const url = new URL(path, window.location.origin).href;
    try {
      if (typeof navigator.share === "function") return await navigator.share({ title, url });
      await navigator.clipboard.writeText(url);
      toast(copied, { done: true });
    } catch (error) {
      // Closing the share sheet is no failure.
      if ((error as Error).name !== "AbortError") toast(`Couldn’t copy the link. Here it is: ${url}`);
    }
    return undefined;
  };
  return { share, toastNode };
}
