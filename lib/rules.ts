export const modes = {
  d20: "Open d20",
  story: "No rules",
  player: "You decide",
  suggest: "DM suggests",
  dm: "DM decides",
};
export type Mode = keyof typeof modes;
export type Decision = "switch" | "keep";
export type Group = "house_rules" | "custom_rules";
export type RuleSettings = {
  ruleset: Mode;
  house_rules: string;
  custom_rules: string;
  rules_revision: number;
};
export const emptyRules: RuleSettings = {
  ruleset: "d20",
  house_rules: "",
  custom_rules: "",
  rules_revision: 0,
};
export const maxRules = 4000;
export function validRules(text: unknown): text is string {
  return (
    typeof text === "string" && !/[\x00\p{Cs}]/u.test(text) && Array.from(text).length <= maxRules
  );
}
export function isMode(value: unknown): value is Mode {
  return typeof value === "string" && Object.hasOwn(modes, value);
}
export function groupFor(mode: Mode): Group | null {
  return mode === "story" ? null : mode === "d20" ? "house_rules" : "custom_rules";
}
export function modeLabel(mode: Mode) {
  return groupFor(mode) === "custom_rules" ? "Custom · " + modes[mode] : modes[mode];
}
export function validRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
