import { Avatar, Icon, Portrait, Stamp } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";
import type { MemberProfile } from "@/index";
import face from "../assets/video-call.webp";

const person: MemberProfile = { id: "1", name: "Ada Example", role: "Founder", business: "", neighborhood: "Greenpoint", area: "North Brooklyn", specialty: "Ceramics", bio: "", lookingFor: "", image: face, catalogueNumber: 7 };
const people: MemberProfile[] = [
  person,
  { ...person, id: "2", name: "Marisol Sample-Testington", specialty: "", role: "Photographer", image: undefined, catalogueNumber: 112 },
  { ...person, id: "3", name: "Bo Li", image: "/missing.webp", neighborhood: "", area: undefined, catalogueNumber: undefined },
];

const entry: Entry = {
  id: "avatar", name: "Avatar, Portrait, Stamp", group: "Display", source: "src/ui/avatar.tsx",
  use: "A person beside her name (Avatar), her portrait as the directory crops it (Portrait), and the card that opens her profile (Stamp). Initials until there is a photo, and when one doesn’t come.",
  render: () => (
    <>
      <Stage title="Avatar" on="app">
        {(["sm", "md", "lg", "xl", "post", "2xl", "3xl"] as const).map((size) => (
          <State key={size} name={size}><div className="flex items-center gap-2"><Avatar size={size} name="Ada Example" src={face} /><Avatar size={size} name="Ada Example" /></div></State>
        ))}
        <State name="each name its field"><div className="flex items-center gap-2">{["Ada", "Bo", "Cleo", "Dee", "Eva", "Fay", "Gia", "Hana", "Ines"].map((n) => <Avatar key={n} name={n} />)}</div></State>
        <State name='tone="stone"'><Avatar tone="stone" name="Ada Example" /></State>
        <State name="with an icon"><Avatar name=""><Icon name="circle-help" /></Avatar></State>
        <State name="photo that fails"><Avatar size="xl" name="Bo Li" src="/missing.webp" /></State>
      </Stage>
      <Stage title="Stamp" on="app">
        <div className="air-sheet w-full">{people.map((m) => <Stamp key={m.id} member={m} />)}</div>
      </Stage>
      <Stage title="Portrait" on="app">
        <State name="photo"><Portrait name="Ada Example" src={face} className="w-28" /></State>
        <State name='tone="stone"'><Portrait tone="stone" name="Ada Example" className="w-28" /></State>
      </Stage>
    </>
  ),
};
export default entry;
