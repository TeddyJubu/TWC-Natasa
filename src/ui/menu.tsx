// Menu: a short list of things to do, or one thing to pick, under the button that opened it. Look: menu.css over the
// panel in popover.css. Arrow keys, Home, End and typing a letter move through it, as ui-sdk has them.
import * as React from "react";
import { MenuContent, MenuItem as Item, MenuItemIndicator, MenuRadioItem } from "@ui-sdk/react/menu";
import { cn } from "@/index";
import { Icon } from "./icon";
import { menuRowClass } from "./menu-class";

export { Menu, MenuRadioGroup, MenuTrigger } from "@ui-sdk/react/menu";

export function MenuPanel({ align = "end", sideOffset = 6, className, ...rest }: React.ComponentProps<typeof MenuContent> & { className?: string }) {
  return <MenuContent align={align} sideOffset={sideOffset} {...rest} className={cn("ui-popover ui-menu", className)} />;
}

type Icons = React.ComponentProps<typeof Icon>["name"];

/** One thing to do: `icon`, its words, `onSelect`. A link is `render={<a href="…" />}`. */
export function MenuItem({ icon, className, children, ...rest }: React.ComponentProps<typeof Item> & { icon?: Icons; className?: string; children: React.ReactNode }) {
  return <Item {...rest} className={menuRowClass(className)}>{icon && <Icon name={icon} className="size-4" />}{children}</Item>;
}

/** One choice of a `MenuRadioGroup`, checked when it is the one; picking it closes the menu. */
export function MenuChoice({ value, children }: { value: string; children: React.ReactNode }) {
  return (
    <MenuRadioItem value={value} closeOnSelect className={menuRowClass()}>
      <span className="ui-menu__check"><MenuItemIndicator><Icon name="check" className="size-4" /></MenuItemIndicator></span>
      {children}
    </MenuRadioItem>
  );
}
