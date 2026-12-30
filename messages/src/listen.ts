// What @socket.io/postgres-adapter leaves unsaid: whether this instance can hear yet. The adapter starts its LISTEN in the
// background, so a fresh instance (and one whose listening connection was just lost) answers before it can hear the
// others, and a message sent through them is missed. `watchListening` is the thin wrapper it is given instead of the
// pool: it notes when the LISTEN for the namespace has really completed, and when that connection ends or fails.
//
// The adapter reconnects by itself after an `end` (about 1 to 3 seconds later); this keeps it honest meanwhile:
//   - `until(ms)` resolves true once an instance is listening and false after `ms`: the handshake waits on it;
//   - `onLost` fires when a connection that was listening goes: the service closes its sockets, so their tabs reconnect
//     and catch up instead of sitting deaf.
import type { DbClient, ListenClient, ListenPool, QueryResult } from "./db.ts";

export type Listening = {
  /** What the adapter gets as its pool: publishes on `query`, its one listening connection from `connect`. */
  facade: { query: (text: string, params?: unknown[]) => Promise<QueryResult>; connect: () => Promise<ListenClient> };
  /** True while a connection holds the LISTEN for the channel. */
  listening: () => boolean;
  /** Resolves true once it is listening (at once if it is), false after `ms`, or when closed. */
  until: (ms: number) => Promise<boolean>;
  /** Gives back every connection handed out, and hands out none after. Waiting `until` calls answer false. */
  close: () => void;
};

export type WatchOptions = {
  /** The ordinary pool: the adapter's publishes and its attachments go through it. */
  query: (text: string, params?: unknown[]) => Promise<QueryResult>;
  /** Where the listening connection comes from. */
  from: ListenPool;
  /** The channel whose LISTEN counts: `<channelPrefix>#/`, the one namespace the service has. */
  channel: string;
  /** A connection that was listening ended or failed, and this is not shutdown. */
  onLost: () => void;
  log: (line: string) => void;
  /** What a log line may say about an error (its kind and code, never its message). */
  describe: (error: unknown) => string;
};

export function watchListening(o: WatchOptions): Listening {
  const text = `LISTEN "${o.channel}"`;
  let closed = false;
  let current: ListenClient | null = null;
  // Every connection handed out and not yet given back, so close() can free one the adapter had not finished setting up
  // (its own close() can only release the one it has).
  const held = new Set<(destroy?: boolean | Error) => void>();
  const waiters = new Set<(heard: boolean) => void>();
  const wake = (heard: boolean) => { for (const w of [...waiters]) w(heard); };

  const facade: Listening["facade"] = {
    query: (sql, params) => o.query(sql, params),
    connect: async () => {
      if (closed) return new Promise<never>(() => {});
      const client = await o.from.connect();
      const release: DbClient["release"] = client.release.bind(client);
      let released = false;
      let gone = false;
      const free = (destroy?: boolean | Error) => { if (!released) { released = true; held.delete(free); release(destroy); } };
      if (closed) { free(true); return new Promise<never>(() => {}); }
      held.add(free);

      // This connection is no longer one that listens (or never became one).
      const lose = () => {
        if (gone) return;
        gone = true;
        if (current !== client) return;
        current = null;
        if (!closed) o.onLost();
      };
      // A dropped connection (the database slept, a deploy) is an event, not a crash. The adapter reconnects on `end`; a
      // connection that failed is destroyed, which makes pg end it, so the adapter hears that and reconnects too.
      client.on("error", (e) => { o.log(`[messages] listen connection failed ${o.describe(e)}`); lose(); free(true); });
      client.on("end", () => { lose(); free(true); });
      // A connection that has listened is never reused for anything else: giving it back closes it.
      client.release = (destroy) => free(destroy ?? true);

      const query = client.query.bind(client);
      client.query = async (sql: string, params?: unknown[]) => {
        const result = await query(sql, params);
        if (sql === text && !gone && !closed) { current = client; wake(true); }
        return result;
      };
      return client;
    },
  };

  return {
    facade,
    listening: () => current !== null,
    until: (ms) => {
      if (current) return Promise.resolve(true);
      if (closed) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => {
        const done = (heard: boolean) => { clearTimeout(timer); waiters.delete(done); resolve(heard); };
        const timer = setTimeout(() => done(false), ms);
        waiters.add(done);
      });
    },
    close: () => {
      closed = true;
      current = null;
      wake(false);
      for (const free of [...held]) free(true);
    },
  };
}
