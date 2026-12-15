// The signed-in pages' class strings that aren't a component (DESIGN.md "Internal tools"): the focus ring and the
// inline link. Buttons and fields are the component library's (src/ui/).
import { cn } from "@/index";

export const ring = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-accent";
export { growField } from "@/ui/input";
export const linkClass = cn("rounded-sm text-sm font-medium text-app-accent underline decoration-1 underline-offset-4 hover:decoration-2", ring);
