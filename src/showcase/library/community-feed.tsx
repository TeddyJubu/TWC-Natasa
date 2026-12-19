// The feed's post, with fictional posts (src/showcase/community-fixtures.ts). Every change stops at Seeded, so a Like
// shows its press, then the error a failed love shows.
import { FeedPost } from "@/features/feed/FeedPost";
import { ProfileLinks } from "@/features/feed/profile-links";
import { feedPosts } from "@/showcase/community-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const Post = ({ name, post, canReply, links = true }: { name: string; post: (typeof feedPosts)[keyof typeof feedPosts]; canReply?: boolean; links?: boolean }) => (
  <State name={name} className="w-full items-stretch max-w-[640px] [&>article]:w-full">
    <ProfileLinks.Provider value={links}><FeedPost post={post} canReply={canReply} onShare={() => {}} /></ProfileLinks.Provider>
  </State>
);

const entry: Entry = {
  id: "feed-post", name: "Feed post", group: "Members", source: "src/features/feed/FeedPost.tsx",
  use: "One post on /feed: her face, the kind, her words (plain text) and photos (her description is the alt text), Like, Comment and Share, and the thread.",
  render: () => (
    <Seeded data={[]}>
      <Stage title="Words, likes and kinds" on="app" className="flex-col">
        <Post name="words, liked by others" post={feedPosts.words} />
        <Post name="an ask she liked" post={feedPosts.loved} />
        <Post name="her own (she may delete it)" post={feedPosts.own} />
        <Post name="an article" post={feedPosts.article} />
      </Stage>
      <Stage title="Photos" on="app" className="flex-col">
        <Post name="one photo" post={feedPosts.onePhoto} />
        <Post name="two photos" post={feedPosts.twoPhotos} />
        <Post name="four photos" post={feedPosts.fourPhotos} />
        <Post name="a photo that didn’t come" post={feedPosts.brokenPhoto} />
      </Stage>
      <Stage title="Thread" on="app" className="flex-col">
        <Post name="three replies, two shown; press Comment to write" post={feedPosts.thread} />
        <Post name="a Guest: reads, no Comment, names unlinked" post={feedPosts.thread} canReply={false} links={false} />
      </Stage>
    </Seeded>
  ),
};

export default entry;
