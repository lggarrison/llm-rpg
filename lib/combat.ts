import type { Entry } from "./journal";

export type Combatants = { hero?: string; actors?: string[] };
export function combatants(entries: Pick<Entry, "name" | "kind">[]): Combatants {
  return {
    hero: entries.find((e) => e.kind === "hero")?.name,
    actors: entries.filter((e) => e.kind === "person" || e.kind === "monster").map((e) => e.name),
  };
}

// A fallback for English narration, including old saves. Only advance an
// explicit handoff. Leave reactions, clarifications and player turns alone.
export function nonPlayerHandoff(text: string, { actors = [], hero }: Combatants = {}) {
  const clean = text
    .replace(/[*_\x60]/g, "")
    .trim()
    .toLowerCase();
  // A separate initiative line can follow an unanswered player question.
  if (
    clean.includes("?") ||
    /\b(?:your (?:reaction|bonus action)|you (?:can|may|still have|have) (?:use |take )?(?:a |your )?(?:reaction|bonus action))\b/.test(
      clean,
    )
  )
    return false;
  // Resolve a forced save or a potion already being administered. An NPC's
  // wound or the mention of a potion by itself cannot advance the player.
  if (/\bcombat continues[.!]?$/.test(clean)) return true;
  const helpless =
    /\byou (?:(?:are|remain|fall|lie|drop|go|are still) (?:stable (?:but |and )?)?unconscious|are (?:down|stable) at 0)|\byou['’]re (?:still )?(?:unconscious|stable but unconscious)|\byour (?:\w+ )?death save\b/.test(
      clean,
    );
  const aid =
    /\b(?:tips?|pours?|administers?|feeds?|gives?|presses?)\b[^.!?]*\b(?:your lips|your mouth|your throat|you (?:a |the |her |his )?(?:healing )?potion|potion to you)\b[^.!?]*[.!]?$/.test(
      clean,
    );
  const awake =
    /\b(?:you (?:wake|awaken|regain consciousness|come to)|your turn|you['’]re awake|your (?:death )?saves? (?:are )?(?:cleared|reset)|you can (?:stand|act|move))\b/.test(
      clean,
    );
  if (
    helpless &&
    !awake &&
    (aid ||
      /\b(?:stable (?:but|and) unconscious|still unconscious|remain unconscious)\b/.test(clean))
  )
    return true;
  const last = clean.split(/\n\s*\n/).at(-1) ?? "";
  if (
    /\b(?:your turn|you(?:'re|’re| are)? (?:act(?:ing)? |up )?next|your (?:reaction|bonus action)|you (?:can|may|still have)|before|pause|paused|waiting for you)\b/.test(
      last,
    )
  )
    return false;
  const line = last.split(/(?<=[.!])\s+|\n/).at(-1) ?? "";
  if (
    !/\b(?:acts next|is up next|up next|turn is next|goes next|is next|next to act)[.! ]*$/.test(
      line,
    )
  )
    return false;
  // HP and saves in surrounding narration can belong to an enemy.
  if (hero && line.includes(hero.toLowerCase())) return false;
  const down =
    /\b(?:you(?:'re|’re| are| remain| fall) unconscious|death[- ]sav(?:e|es|ing throw)|0\s*\/\s*\d+\s*hp)\b/.test(
      clean,
    );
  return (
    actors.some((name) => name.trim() && line.includes(name.toLowerCase())) ||
    (down && /\b(?:her turn|his turn|their turn|up next|acts next|goes next)\b/.test(line))
  );
}
