// In the community: this week's question in the club's voice, the Monday Highlight, and what the last seven days held. Look: week.css.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "@/index";
import { Icon, QueryGate } from "@/ui";
import { adminHomeQuery } from "../queries";
import { Block, PageLink } from "./block";
import type { HomeCommunity } from "./home";
import { diaryDay } from "./week-days";

export function Community() {
  const home = useQuery(adminHomeQuery);
  return (
    <Block id="home-community" title="In the community">
      <QueryGate query={home} what="the community’s week" rows={4}>
        {({ community: c }) => <div className="ahm"><Question question={c.question} /><Highlights picks={c.highlights} /><Lately c={c} /></div>}
      </QueryGate>
    </Block>
  );
}

/** The question has the part's one colour; a week without one has none. */
function Question({ question: q }: { question: HomeCommunity["question"] }) {
  return (
    <div className={cn("ahm-q", q && "twc-c-ev-pink")}>
      <h3 className="air-lbl">This week’s question</h3>
      <p className="ahm-q__words" data-long={(q && q.question.length > 90) || undefined}>{q ? q.question : "No question is set for this week."}</p>
      <p className="ahm-q__foot">
        <span>{!q ? "Members answer a new one every Monday." : q.answers === 0 ? "Nobody has answered yet" : q.answers === 1 ? "1 member has answered" : `${q.answers} members have answered`}</span>
        <PageLink page="question" className="ah-more twc-hit">{q ? "Open the question" : "Set the question"}<Icon name="arrow-right" /></PageLink>
      </p>
    </div>
  );
}

function Highlights({ picks: [now, next] }: { picks: HomeCommunity["highlights"] }) {
  return (
    <div className="ahm-part">
      <h3>Monday Highlight</h3>
      <dl className="ahm-picks">
        <div><dt>This week, Monday {diaryDay(now.week).date}</dt><dd data-none={!now.name || undefined}>{now.name ?? "Nobody was picked"}</dd></div>
        <div>
          <dt>Next week, Monday {diaryDay(next.week).date}</dt><dd data-none={!next.name || undefined}>{next.name ?? "Nobody picked yet"}</dd>
          <dd className="ahm-picks__go"><PageLink page="highlights" className="ah-more twc-hit">{next.name ? "Change" : "Pick someone"}<span className="sr-only"> for next Monday</span><Icon name="arrow-right" /></PageLink></dd>
        </div>
      </dl>
    </div>
  );
}

const some = (n: number, one: string, many = `${one}s`) => <><b data-none={n === 0 || undefined}>{n}</b> <span>{n === 1 ? one : many}</span></>;

/** Six figures set as a run of words, the way one would say them; a week with none is a sentence. */
function Lately({ c }: { c: HomeCommunity }) {
  const quiet = c.posts + c.replies + c.roomMessages + c.guestbookNotes + c.introductions + c.newsletter === 0;
  return (
    <div className="ahm-part">
      <h3>In the last seven days</h3>
      {quiet ? (
        <>
          <p className="ahm-quiet">A quiet week.</p>
          <p className="ahm-quiet__more">Nobody posted, wrote in a room, signed a guestbook or joined the newsletter.</p>
          <p className="ahm-run"><Link to="/feed" className="ahm-fig">Feed</Link><Link to="/rooms" className="ahm-fig">Rooms</Link><PageLink page="newsletter" className="ahm-fig">Newsletter</PageLink></p>
        </>
      ) : (
        <ul className="ahm-run">
          <li><Link to="/feed" className="ahm-fig">{some(c.posts, "post")}</Link></li>
          <li className="ahm-fig">{some(c.replies, "reply", "replies")}</li>
          <li><Link to="/rooms" className="ahm-fig">{some(c.roomMessages, "room message")}</Link></li>
          <li className="ahm-fig">{some(c.guestbookNotes, "guestbook note")}</li>
          <li className="ahm-fig">{some(c.introductions, "introduction")}</li>
          <li><PageLink page="newsletter" className="ahm-fig">{some(c.newsletter, "newsletter sign-up")}</PageLink></li>
        </ul>
      )}
    </div>
  );
}
