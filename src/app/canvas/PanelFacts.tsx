/** A panel's three facts (canvas `.twc-panel__info`): columns, and on a phone ruled rows with the name left and the fact right. */
export const PanelFacts = ({ facts }: { facts: [string, string][] }) => (
  <div className="twc-panel__info">
    {facts.map(([name, fact]) => <p key={name}><span>{name}</span> <span>{fact}</span></p>)}
  </div>
);
