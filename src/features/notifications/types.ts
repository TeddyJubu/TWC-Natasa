// What Account → Notifications reads and sends (TWCN-19). Client-safe.
import type { EmailMode, Group } from "./catalogue";

export type GroupView = {
  group: Group;
  label: string;
  about: string;
  /** Why it is always on; null when she chooses. */
  required: string | null;
  email: EmailMode;
  modes: EmailMode[];
  /** True when she chose; false when it follows the default. */
  chosen: boolean;
  /** Whether it shows on her bell; null for a group the bell never shows. A required group's is always true. */
  inApp: boolean | null;
};

/** One line on her bell: a fixed sentence per kind and where it leads (a path on the site). */
export type BellItem = {
  id: number;
  /** Its group and the group's name, as on Account → Notifications: the card's tile and the words over its line. */
  group: Group; label: string;
  text: string; link: string; at: number; read: boolean;
};
export type BellView = { unread: number; items: BellItem[] };

export type NotificationsView = {
  /** An approved member or an admin; anyone else gets only the required mail. */
  member: boolean;
  groups: GroupView[];
  /** Hers as an admin: whether the club inbox is set, and her own copies. */
  admin: { clubInbox: boolean; groups: GroupView[] } | null;
  /** The newsletter (Beehiiv, its own consent): subscribed, said no, or never asked. */
  newsletter: "on" | "off" | "none";
};

/** One device she turned push on for. */
export type PushDevice = { id: number; endpoint: string; label: string; createdAt: number; lastSuccessAt: number | null };
export type PushGroupView = { group: Group; label: string; push: boolean };

/** Browser push on Account → Notifications (PR 4). */
export type PushView = {
  /** The site's VAPID public key: null while push is off on the server, or for an account that isn't in. */
  publicKey: string | null;
  member: boolean;
  devices: PushDevice[];
  /** Her member groups that can push, and an admin's own. */
  groups: PushGroupView[];
  adminGroups: PushGroupView[];
};
