// A message's words, drawn as text. The one thing made of them is an `https:` link, which opens in a new tab and tells the
// page it came from nothing (messages-format.ts `pieces`). Never `dangerouslySetInnerHTML`.
import * as React from "react";
import { pieces } from "./messages-format.ts";

export function MessageBody({ body }: { body: string }) {
  return (
    <p className="msg-text">
      {pieces(body).map((p, i) => p.href
        ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer nofollow" className="msg-link">{p.text}<span className="sr-only"> (opens in a new tab)</span></a>
        : <React.Fragment key={i}>{p.text}</React.Fragment>)}
    </p>
  );
}
