import * as React from "react";
import { Changing, Tab, TabLink, TabLinks, TabList, TabPanel, TabPanels, Tabs, type TabLook } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const WORDS = {
  one: "Twelve answers so far, newest first.",
  two: "Seven questions, each edited in place. Add one at the end, drag to reorder, and mark the ones everyone must answer. Nothing is saved until you press Save, and answers already given keep the words they were given to.",
  three: "Who can open the form, and when it closes.",
};

function Demo({ look, size, names = ["Answers", "Questions", "Settings"] }: { look?: TabLook; size?: "compact"; names?: string[] }) {
  const [tab, setTab] = React.useState("one");
  return (
    <div className="w-full max-w-xl">
      <Tabs value={tab} onChange={setTab} className="flex flex-col gap-4">
        <TabList label="Demo" look={look} size={size}>{names.map((n, i) => <Tab key={n} value={Object.keys(WORDS)[i]!}>{n}</Tab>)}</TabList>
        <TabPanels on={tab}>
          {Object.entries(WORDS).slice(0, names.length).map(([k, text]) => <TabPanel key={k} value={k}><p>{text}</p></TabPanel>)}
        </TabPanels>
      </Tabs>
      <p className="mt-4 border-t border-sb-ink pt-3 text-sm">The page goes on here.</p>
    </div>
  );
}

function Book() {
  const [tab, setTab] = React.useState("The basics");
  const names = ["The basics", "Work", "Favorites", "My market", "This month", "Guestbook"];
  return (
    <div data-con="wq" className="w-full max-w-2xl"><Tabs value={tab} onChange={setTab}>
      <TabList label="Her pages" look="book">{names.map((n) => <Tab key={n} value={n}>{n}</Tab>)}</TabList>
      <TabPanels on={tab}>{names.map((n, i) => <TabPanel key={n} value={n} className="lex-sheet lex-page"><p>{n}: {"a line of her answers. ".repeat(i + 1)}</p></TabPanel>)}</TabPanels>
    </Tabs></div>
  );
}

function Unread() {
  const [n, setN] = React.useState(4);
  const [tab, setTab] = React.useState("all");
  return (
    <Tabs value={tab} onChange={setTab} className="flex items-center gap-3">
      <TabList label="Show" size="compact"><Tab value="all">All</Tab><Tab value="unread">Unread (<Changing value={n} roll>{n}</Changing>)</Tab></TabList>
      <button type="button" className="twc-link twc-hit text-sm" onClick={() => setN(n + 1)}>One more arrives</button>
    </Tabs>
  );
}

const entry: Entry = {
  id: "tabs", name: "Tabs, TabLinks", group: "Navigation", source: "src/ui/tabs.tsx",
  use: "Several views in one place. Tabs when they share the page (arrow keys move between them), TabLinks when each view has its own address.",
  render: () => (
    <>
      <Stage title='look="pill" · a form, an automation' on="app"><Demo /></Stage>
      <Stage title='size="compact" · a toolbar' on="app"><Unread /></Stage>
      <Stage title='look="outline" · sign in'><Demo look="outline" names={["Log in", "Create account"]} /></Stage>
      <Stage title='look="book" · a member’s profile' on="app"><Book /></Stage>
      <Stage title="TabLinks · an admin area, scrolling sideways below lg" on="app">
        <State name="current and others" className="w-full">
          <TabLinks label="Demo pages" name="demo" scrolls className="w-full">
            {["Applications", "Members", "Reviews", "Weekly question", "Spotlight"].map((n) => <TabLink key={n} to="/about" current={n === "Members"}>{n}</TabLink>)}
          </TabLinks>
        </State>
      </Stage>
    </>
  ),
};
export default entry;
