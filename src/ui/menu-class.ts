import { cn } from "@/index";

/** A menu's row (menu.css), for a link or a button in a Popover that is a list of places to go (the account menu). */
export const menuRowClass = (className?: string) => cn("ui-menu-row", className);
