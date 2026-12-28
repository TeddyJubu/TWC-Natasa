// The feed's post, with fictional posts (src/showcase/community-fixtures.ts). Every change stops at Seeded, so a Like
// shows its press, then the error a failed love shows.
import { FeedPost } from "@/features/feed/FeedPost";
import { feedPosts } from "@/showcase/community-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const Post = ({ name, post, canReply }: { name: string; post: (typeof feedPosts)[keyof typeof feedPosts]; canReply?: boolean }) => (
  <State name={name} className="w-full items-stretch max-w-[640px] [&>article]:w-full">
    <FeedPost post={post} canReply={canReply} />
  </State>
);

const entry: Entry = {
  id: "feed-post", name: "Feed post", group: "Members", source: "src/features/feed/FeedPost.tsx",
  use: "One post on /feed: her face, the kind, her words (plain text) and photos (her description is the alt text), Like, Comment, Repost, Save and Share, a poll or the post she quotes, the menu of the rest (edit, follow, mute, report, delete), and the thread.",
  render: () => (
    <Seeded data={[]}>
      <Stage title="Words, likes and kinds" on="app" className="flex-col">
        <Post name="words, liked by others" post={feedPosts.words} />
        <Post name="an ask she liked" post={feedPosts.loved} />
        <Post name="her own (she may delete it)" post={feedPosts.own} />
        <Post name="an article" post={feedPosts.article} />
      </Stage>
      <Stage title="Passed on, quoted, tagged" on="app" className="flex-col">
        <Post name="a link, a #tag and a member she names; reposted, saved, edited" post={feedPosts.tagged} />
        <Post name="passed on by a member" post={feedPosts.reposted} />
        <Post name="quoting another post" post={feedPosts.quoting} />
        <Post name="the quoted post is gone" post={feedPosts.quoteGone} />
        <Post name="reported, as an admin sees it" post={feedPosts.reported} />
      </Stage>
      <Stage title="Polls" on="app" className="flex-col">
        <Post name="before she votes: no result yet" post={feedPosts.poll} />
        <Post name="after her vote" post={feedPosts.pollVoted} />
        <Post name="closed with no votes" post={feedPosts.pollClosed} />
      </Stage>
      <Stage title="Photos" on="app" className="flex-col">
        <Post name="one photo" post={feedPosts.onePhoto} />
        <Post name="two photos" post={feedPosts.twoPhotos} />
        <Post name="four photos" post={feedPosts.fourPhotos} />
        <Post name="a photo that didn’t come" post={feedPosts.brokenPhoto} />
      </Stage>
      <Stage title="Thread" on="app" className="flex-col">
        <Post name="three replies, two shown; press Comment to write" post={feedPosts.thread} />
        <Post name="a Guest: reads, no Comment" post={feedPosts.thread} canReply={false} />
      </Stage>
    </Seeded>
  ),
};

export default entry;
