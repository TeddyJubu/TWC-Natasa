// The Lexicon card in every version, with fictional members (src/showcase/lexicon-fixtures.ts). Hover (a fine pointer),
// a tap or Enter turns one over; Escape or the round arrow turns it back.
import { CardDeck, EmptySeatCard, LexiconCard, MoreMembersCard } from "@/features/directory/LexiconCard";
import { lexAmbassador, lexBusiness, lexMember, lexNoPhoto, lexUptown, lexVisitor } from "@/showcase/lexicon-fixtures";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "lexicon-card", name: "Lexicon card", group: "Members", source: "src/features/directory/LexiconCard.tsx",
  use: "A member on /directory, her constellation’s page and the map’s dialog: the front, and the back with her answers, Learn more and Say hi.",
  render: () => (
    <>
      <Stage title="Member · Business · Ambassador (lead) · no portrait · nonprofit" on="app" className="block">
        <CardDeck label="Lexicon cards">
          <LexiconCard card={lexMember} />
          <LexiconCard card={lexBusiness} />
          <LexiconCard card={lexAmbassador} lead />
          <LexiconCard card={lexNoPhoto} />
          <LexiconCard card={lexUptown} />
        </CardDeck>
      </Stage>
      <Stage title="Other versions" on="app" className="block">
        <CardDeck label="Other card versions">
          <EmptySeatCard con="uptown" />
          <LexiconCard card={lexVisitor} version="visitor" />
          <LexiconCard card={{ ...lexMember, key: "basic", basic: true, currently: undefined }} />
          <LexiconCard card={{ ...lexMember, key: "featured", featured: true }} />
          <LexiconCard card={{ ...lexBusiness, key: "featured-business", featured: true }} />
          <MoreMembersCard />
        </CardDeck>
        <State name="open seat · visitor (built, not shown yet) · the Guest tier’s basic card · featured this week, Member and Business · the directory’s closing card"><span /></State>
      </Stage>
    </>
  ),
};
export default entry;
