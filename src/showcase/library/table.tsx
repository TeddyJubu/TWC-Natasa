import { Button, Chip, FactsTable, Table } from "@/ui";
import { Stage, type Entry } from "@/showcase/library-kit";

const ROWS = [["Ada Example", "Approved", "Greenpoint", 12], ["Marisol Sample-Testington", "Pending", "Sunnyside", 3], ["Bo Li", "Declined", "Long Island City", 104]] as const;
const TONE = { Approved: "ok", Pending: "pending", Declined: "no" } as const;

const entry: Entry = {
  id: "table", name: "Table, FactsTable", group: "Display", source: "src/ui/table.tsx",
  use: "Things compared by the same facts. Table scrolls sideways when it is narrower than it can be; below 78rem the admin’s lists are stacked rows instead. FactsTable is words to read, and stacks on a phone.",
  render: () => (
    <>
      <Stage title="Table" on="app">
        <Table label="Members" minWidth="44rem" columns={["Name", "Status", "Neighborhood", { head: "RSVPs", num: true }, { head: "Actions", hidden: true }]} className="w-full">
          <tbody>{ROWS.map(([name, status, hood, n]) => (
            <tr key={name}><th scope="row">{name}</th><td><Chip tone={TONE[status]}>{status}</Chip></td><td>{hood}</td><td data-num>{n}</td><td><Button size="compact" variant="outline">Open</Button></td></tr>
          ))}</tbody>
        </Table>
      </Stage>
      <Stage title="Dense figures" on="app">
        <Table dense label="Your profile by week" columns={["Week of", { head: "Views", num: true }, { head: "Messages", num: true }]} className="w-full max-w-md">
          <tbody>{[["Dec 7", 18, 2], ["Nov 30", 9, 0], ["Nov 23", 24, 1]].map(([week, a, b]) => <tr key={week}><th scope="row">{week}</th><td data-num>{a}</td><td data-num>{b}</td></tr>)}</tbody>
        </Table>
      </Stage>
      <Stage title="FactsTable">
        <h4 id="facts-demo" className="sr-only">What she gets</h4>
        <FactsTable labelledBy="facts-demo" head={["What she gets", "Guest", "Member", "Business"]} rows={[["Directory", "Her own page", "Everyone’s pages", "Everyone’s pages, and a shop window"], ["Events", "Public ones", "All", "All, and hosts her own"]]} />
      </Stage>
    </>
  ),
};
export default entry;
