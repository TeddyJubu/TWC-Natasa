// The top of Home: the day, and the two ways to anywhere (find something, add something). Look: start.css.
import * as React from "react";

/** The browser's own day; nothing until the page is the browser's, so the server's HTML never names another one. */
export function Start() {
  const [today, setToday] = React.useState("");
  React.useEffect(() => setToday(new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })), []);
  return <div className="ahs-top"><p className="ahs-day">{today || " "}</p></div>;
}
