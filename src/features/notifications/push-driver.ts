// Where PushSettings turns this browser's notifications on and off. The page uses the browser's own; the workbench
// provides an inert one, since unsubscribing acts on the real browser whatever device a specimen shows.
import * as React from "react";
import { turnOffPush, turnOnPush } from "./push-client";

export type PushDriver = { turnOn: typeof turnOnPush; turnOff: typeof turnOffPush };
export const PushDriverContext = React.createContext<PushDriver>({ turnOn: turnOnPush, turnOff: turnOffPush });
