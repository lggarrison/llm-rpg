import type { Model } from "./models";
import type { Mode, Decision } from "./rules";

export type Campaign = {
  id: string;
  title: string;
  manual_title: boolean;
  updated_at: string;
  dm_model: Model;
};
export const maxTitle = 96;
// Match PostgreSQL's character count and never cut an emoji in half.
export function limitTitle(text: string) {
  return Array.from(text).slice(0, maxTitle).join("");
}
export function titleFrom(text: string) {
  const first = text.split(/[.!?\n]/)[0].trim() || text.trim();
  const letters = Array.from(first.replace(/\s+/g, " "));
  return letters.length <= 52
    ? letters.join("")
    : letters
        .slice(0, 50)
        .join("")
        .replace(/\s+\S*$/, "") + "…";
}
export function campaignName(value: unknown) {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name && Array.from(name).length <= maxTitle && !/[\x00-\x1F\x7F\p{Cs}]/u.test(name)
    ? name
    : null;
}
export type Roll = {
  reason: string;
  count: number;
  sides: number;
  values: number[];
  adjudication?: string;
};
export type Message = {
  ending?: boolean;
  successor?: boolean;
  turn_id: string;
  ruleset?: Mode | null;
  rules_revision?: number;
  proposed_ruleset?: Mode | null;
  decision?: Decision | null;
  dm_model?: Model | null;
  role: "user" | "assistant";
  content: string;
  rolls: Roll[];
  status: "pending" | "complete";
};
export type StreamEvent =
  | { type: "started"; model: Model; mode?: Mode | null; revision?: number }
  | { type: "text"; text: string }
  | { type: "roll"; roll: Roll }
  | {
      type: "rules";
      ending?: boolean;
      mode: Mode;
      revision: number;
      proposal: Mode | null;
      text: string | null;
    }
  | { type: "paused" }
  | { type: "done" }
  | { type: "title"; title: string }
  | { type: "error"; message: string };
export const maxAction = 8000;
export const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
