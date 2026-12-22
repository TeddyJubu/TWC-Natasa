import { ShareMenu } from "@/app/share/ShareMenu";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "share-menu", name: "ShareMenu", group: "Overlays", source: "src/app/share/ShareMenu.tsx",
  use: "Share on a published post or article: Copy link, WhatsApp, Facebook, X, LinkedIn, Email and Text message, plain links, with one line that people must be members and sign in. On a device with a share sheet, Share opens it and a second button opens the menu. Never on a draft.",
  render: () => (
    <Stage title="Open it" on="app" className="min-h-[420px]">
      <State name='kind="post", look="act" (in a post’s row)'><ShareMenu kind="post" path="/feed?post=example" /></State>
      <State name='kind="article", look="button" (on the article’s page)'><ShareMenu kind="article" path="/articles/example" look="button" /></State>
    </Stage>
  ),
};
export default entry;
