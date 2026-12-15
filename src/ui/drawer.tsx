// Drawer: the menus that slide in from the left below lg. Look: drawer.css. ui-sdk moves it, follows a swipe, keeps the
// page behind it inert and gives focus back to the button that opened it.
import * as React from "react";
import { Drawer as Root, DrawerBackdrop, DrawerClose, DrawerContent, DrawerTrigger } from "@ui-sdk/react/drawer";
import { IconButton } from "./button";
import { Icon } from "./icon";

/**
 * Its head stays while the rest scrolls. A link inside that leads somewhere closes it: `onOpenChange(false)`.
 * @example <Drawer open={open} onOpenChange={setOpen} label="Menu" closeLabel="Close menu" head={<Brand />}
 *   trigger={<IconButton label="Open menu"><Icon name="menu" className="size-5" /></IconButton>}>…</Drawer>
 */
export function Drawer({ open, onOpenChange, label, trigger, head, closeLabel = "Close", children }: {
  open: boolean; onOpenChange: (open: boolean) => void;
  /** Its accessible name. */
  label: string;
  /** The button that opens it. */
  trigger: React.ReactElement;
  head: React.ReactNode; closeLabel?: string; children: React.ReactNode;
}) {
  return (
    <Root side="left" open={open} onOpenChange={onOpenChange}>
      <DrawerTrigger render={trigger} />
      <DrawerBackdrop className="ui-drawer-scrim" />
      <DrawerContent aria-label={label} className="ui-drawer">
        <div className="ui-drawer__head">
          {head}
          <DrawerClose render={<IconButton label={closeLabel} lean="turn"><Icon name="x" className="size-5" /></IconButton>} />
        </div>
        <div className="ui-scroll ui-drawer__body">{children}</div>
      </DrawerContent>
    </Root>
  );
}
