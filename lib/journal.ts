export const sections = {
  hero: "Hero",
  person: "People",
  monster: "Creatures",
  item: "Items",
  place: "Places",
  rule: "Rules",
} as const;
export type Kind = keyof typeof sections;
export type Holdings = Record<string, number | null>;
export type Fields = {
  name: string;
  detail: string;
  stats: string;
  holdings?: Holdings;
  place?: string;
};
export type Entry = Fields & {
  id: string;
  kind: Kind;
  source: string;
  unique?: boolean;
  deceased?: boolean;
  reviewEnding?: boolean;
  lastSeen?: number;
  reference?: string;
  temporary?: boolean;
  template?: string;
};
export type Visit = {
  source: string;
  place: string;
  arrival: number;
  departure?: number | null;
  observation: string;
};
export type Journal = {
  clock: number;
  combatRound?: number;
  scene?: string | null;
  entries: Entry[];
  visits: Visit[];
};
export type Book = {
  world: Journal;
  revision: number;
  latest: number;
  checkpoint: number;
  behind: boolean;
  nextCheck?: number;
  edition: string;
  choice: "live" | "offer" | "scan" | "review";
  draft: Journal | null;
  remaining: number;
  total: number;
};
export const emptyWorld = (): Journal => ({ clock: 0, entries: [], visits: [] });
export function storyTime(time: number) {
  const hours = Math.floor(time / 3600) % 24;
  return (
    "Day " +
    (1 + Math.floor(time / 86400)) +
    " · " +
    (hours % 12 || 12) +
    ":" +
    String(Math.floor(time / 60) % 60).padStart(2, "0") +
    (time % 60 ? ":" + String(time % 60).padStart(2, "0") : "") +
    (hours < 12 ? " AM" : " PM")
  );
}
export type JournalAction = "sync" | "scan" | "skip" | "build" | "accept" | "edit" | "remove";
export type JournalRequest = {
  action: JournalAction;
  revision?: number;
  latest?: number;
  draft?: boolean;
  id?: string;
  fields?: Partial<Fields>;
  repairAt?: number;
};
