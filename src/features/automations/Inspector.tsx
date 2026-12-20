// The map's inspector: the chosen step's settings (StepFields.tsx), where each of its ways out goes ("Then go to", the
// keyboard's way to join steps), and Delete step. Edits go back to the editor as patches.
import { Button, Field, Icon, Select } from "@/ui";
import { NODE_LABELS, PORT_LABELS, nextOf, portsOf, triggerOf, type Graph, type GraphNode, type Port } from "./graph";
import { KIND_ICON, targetsFor, type Choice } from "./edit";
import { StepFields } from "./StepFields";

const meta = "text-[13px]/[1.5] text-app-muted";

/** "Then go to" for each way out: the steps an arrow there would be accepted for, or nothing (the run ends). */
function WaysOut({ node, graph, nameOf, onJoin }: { node: GraphNode; graph: Graph; nameOf: (n: GraphNode) => string; onJoin: (port: Port, to: string) => void }) {
  return (
    <div role="group" aria-label="Where it goes next" className="flex flex-col gap-3 border-t border-air-line pt-4">
      {portsOf(node.kind).map((port) => {
        const id = `step-${node.id}-goto-${port}`;
        const text = node.kind === "condition" ? `${PORT_LABELS[port]}: then go to` : "Then go to";
        return (
          <Field key={port} id={id} label={text}>
            <Select value={nextOf(graph, node.id, port) ?? ""} onValueChange={(to) => onJoin(port, to)}>
              <option value="">Nothing: the run ends here</option>
              {targetsFor(graph, node.id, port).map((n) => <option key={n.id} value={n.id}>{nameOf(n)}</option>)}
            </Select>
          </Field>
        );
      })}
    </div>
  );
}

export type InspectorProps = {
  node: GraphNode | undefined;
  graph: Graph;
  /** The neighborhoods a condition can name; null when they couldn't load. */
  neighborhoods: readonly Choice[] | null;
  nameOf: (n: GraphNode) => string;
  onChange: (id: string, patch: Partial<GraphNode["config"]>, field: string) => void;
  onJoin: (from: string, port: Port, to: string) => void;
  onDelete: (id: string) => void;
  /** Touch: the panel sits below the canvas, so it offers a way back up to the card. */
  onBack?: (id: string) => void;
};

/** The chosen step's settings, or a line saying how to choose one. */
export function Inspector({ node, graph, neighborhoods, nameOf, onChange, onJoin, onDelete, onBack }: InspectorProps) {
  if (!node) {
    return (
      <section aria-label="Step settings" className="aut-inspector">
        <p className="font-display text-[22px]/[1.2] text-ink">Step settings</p>
        <p className={meta}>{onBack ? "Tap a card on the map to" : "Choose a card on the map (or Tab to it) to"} change what it does and where it goes next.</p>
      </section>
    );
  }
  const change = (patch: Partial<GraphNode["config"]>, field: string) => onChange(node.id, patch, field);
  return (
    <section aria-labelledby={`step-${node.id}-title`} className="aut-inspector">
      <div className="flex items-center gap-2">
        <Icon name={KIND_ICON[node.kind]} className="size-4.5" />
        <h2 id={`step-${node.id}-title`} tabIndex={-1} className="font-display text-[22px]/[1.2] text-ink outline-none">{NODE_LABELS[node.kind]}</h2>
      </div>
      <StepFields key={node.id} node={node} neighborhoods={neighborhoods} trigger={triggerOf(graph)?.config.trigger} onChange={change} />
      <WaysOut node={node} graph={graph} nameOf={nameOf} onJoin={(port, to) => onJoin(node.id, port, to)} />
      {node.kind === "trigger"
        ? <p className={meta}>Every automation starts with its trigger, so it can’t be removed.</p>
        : (
          <div>
            <Button variant="outline" size="compact" onClick={() => onDelete(node.id)}>
              <Icon name="trash" className="size-4" />Delete step
            </Button>
          </div>
        )}
      {onBack && (
        <Button variant="outline" size="compact" className="self-start" onClick={() => onBack(node.id)}>
          <Icon name="arrow-up" className="size-4" />Back to the map
        </Button>
      )}
    </section>
  );
}
