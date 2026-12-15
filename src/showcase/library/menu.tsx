import * as React from "react";
import { buttonClass, Menu, MenuChoice, MenuItem, MenuPanel, MenuRadioGroup, MenuTrigger } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

function Sort() {
  const [order, setOrder] = React.useState("new");
  return (
    <Menu>
      <MenuTrigger className={buttonClass({ variant: "outline" })}>Sort</MenuTrigger>
      <MenuPanel align="start">
        <MenuRadioGroup value={order} onValueChange={setOrder}>
          <MenuChoice value="new">Newest first</MenuChoice>
          <MenuChoice value="old">Oldest first</MenuChoice>
          <MenuChoice value="unread">Unread first</MenuChoice>
        </MenuRadioGroup>
      </MenuPanel>
    </Menu>
  );
}

const entry: Entry = {
  id: "menu", name: "Menu", group: "Overlays", source: "src/ui/menu.tsx",
  use: "Things to do, or one thing to pick, behind one button. Arrow keys move through it, a letter jumps. Places to go are links in a Popover.",
  render: () => (
    <Stage title="Open it" on="app" className="min-h-[320px]">
      <State name="things to do">
        <Menu>
          <MenuTrigger className={buttonClass({ variant: "outline" })}>More</MenuTrigger>
          <MenuPanel align="start">
            <MenuItem value="unread" icon="mail">Mark unread</MenuItem>
            <MenuItem value="spam" icon="octagon-alert" disabled>Report spam</MenuItem>
            <MenuItem value="gmail" icon="external-link" render={<a href="https://example.com" target="_blank" rel="noopener noreferrer" />}>Open in Gmail</MenuItem>
          </MenuPanel>
        </Menu>
      </State>
      <State name="one of them (MenuChoice)"><Sort /></State>
    </Stage>
  ),
};
export default entry;
