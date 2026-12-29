// Who can see it, as one quiet button in the composer's foot that says the answer and opens the choices (audience.ts).
import { Icon, Menu, MenuChoice, MenuPanel, MenuRadioGroup, MenuTrigger, TextButton } from "@/ui";
import { audienceChoice, audienceChoices, type Audience, type PostsTo } from "./audience";

export function AudienceMenu({ to, value, onChange, disabled }: { to: PostsTo; value: Audience; onChange: (value: Audience) => void; disabled?: boolean }) {
  const chosen = audienceChoice(to, value);
  return (
    <Menu>
      <MenuTrigger render={(
        <TextButton look="quiet" className="air-compose-tool air-compose-who" disabled={disabled} aria-label={`Who can see it: ${chosen.label}`}>
          <Icon name={chosen.value === "public" ? "globe" : "users"} className="size-3.75" />{chosen.label}<Icon name="chevron-down" className="size-3.5" />
        </TextButton>
      )} />
      <MenuPanel align="start" className="air-who-menu">
        <MenuRadioGroup value={chosen.value} onValueChange={(next) => onChange(next as Audience)}>
          {audienceChoices(to).map((c) => (
            <MenuChoice key={c.value} value={c.value}><span><b>{c.label}</b><span className="air-who-more">{c.description}</span></span></MenuChoice>
          ))}
        </MenuRadioGroup>
      </MenuPanel>
    </Menu>
  );
}
