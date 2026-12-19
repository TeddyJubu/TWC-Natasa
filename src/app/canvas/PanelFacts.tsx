/** A panel's three facts (canvas `.twc-panel__info`): the name over the fact, in columns, and on a phone one under another (the Claude export; owner’s request, 2026-12-19). */
export const PanelFacts = ({ facts }: { facts: [string, string][] }) => (
  <div className="twc-panel__info">
    {facts.map(([name, fact]) => <p key={name}><span>{name}</span> <span>{fact}</span></p>)}
  </div>
);
