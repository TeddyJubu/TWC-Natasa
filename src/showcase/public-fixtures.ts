// Showcase only: what the public forms' specimens send instead of the server. Nothing leaves the page.
const after = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Takes a moment, then lands: the busy button, then the thank-you. */
export const sendsSlowly = async () => { await after(1400); };
/** Takes a moment, then refuses with the server's own sentence. */
export const refuses = async () => {
  await after(900);
  throw new Error("We couldn’t send that just now. Please try again in a little while.");
};
