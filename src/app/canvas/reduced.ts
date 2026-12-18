/** Whether she asked for less motion. False where there is no matchMedia (the server, jsdom). */
export const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
