import { storyElapsed } from "./story-time";
import { createHash } from "node:crypto";
import {
  sections,
  type Entry,
  type Fields,
  type Holdings,
  type Journal,
  type Kind,
} from "./journal";
import type { Mode } from "./rules";
import { Problem } from "./request";

type Correction = { at: number; fields: Partial<Fields> };
export type RecordEntry = Entry & {
  secret?: string;
  depleted?: string[];
  corrections?: Correction[];
  design?: Design;
  designFamily?: string;
};
export type World = Omit<Journal, "entries"> & { entries: RecordEntry[] };
export type Design = { name: string; base: string; traits: string };
export type Template = Design & { family: string; kind: Kind; key: string; terms: string[] };
export type TurnInfo = {
  turn_id: string;
  position: number;
  content: string;
  ruleset?: Mode | null;
  action?: string;
  ending?: boolean;
  successor?: boolean;
  rolls?: { reason: string }[];
  active_rules?: string | null;
  rule_draft?: string | null;
};
type Fact = {
  id: string;
  kind: string;
  name: string;
  detail?: string;
  stats?: string;
  secret?: string;
  place?: string;
  unique?: boolean;
  evidence: string;
  design?: Design | null;
  carriedBy?: string;
  carriedQuantity?: number | null;
};
type Group = Omit<Fact, "kind"> & { count: number };
type Move = { item: string; from?: string; to?: string; quantity: number | null; evidence: string };
export type Report = {
  entries: Fact[];
  groups?: Group[];
  combatRound?: number;
  combatEnded?: boolean;
  safeToReturn?: boolean;
  moves: Move[];
  seconds: number;
  scene?: string;
  observation?: string;
};
export type Reference = { topic: string; page?: number; excerpt?: string; stale?: boolean };

function check(condition: unknown): asserts condition {
  if (!condition) throw new Problem(422, "Check the entry, its references and its quantities.");
}
const safeId = (id: unknown): id is string =>
  typeof id === "string" &&
  /^[a-z][a-z0-9_-]{0,63}$/.test(id) &&
  !Object.hasOwn(Object.prototype, id);
const validText = (s: unknown, max = 1600): s is string =>
  typeof s === "string" && s.length <= max && !/[\u0000-\u0008]/.test(s);
const normalize = (s: string) => s.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
export const terms = (s: string) =>
  Array.from(
    new Set(
      (normalize(s).match(/[\p{L}\p{N}]{3,}/gu) ?? []).flatMap((word) =>
        word.endsWith("s") && word.length > 4 ? [word, word.slice(0, -1)] : [word],
      ),
    ),
  ).slice(0, 50);
export const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export function family(mode: Mode | null | undefined, edition: string, rules: string) {
  if (mode === "d20") return "d20:" + edition + (rules.trim() ? ":" + digest(rules) : "");
  if (!mode || mode === "story") return "story";
  return mode + ":" + digest(rules);
}
export function templateFor(
  record: RecordEntry,
  d: Design | null,
  family: string,
): Template | null {
  if (
    !d ||
    !["monster", "item"].includes(record.kind) ||
    !validText(d.name, 90) ||
    !d.name.trim() ||
    !validText(d.base, 90) ||
    !validText(d.traits, 600) ||
    !d.traits.trim()
  )
    return null;
  // Only portable fields belong to the account. Never spread a campaign record here.
  const key = digest(
    JSON.stringify([
      record.kind,
      normalize(d.base),
      normalize(d.name),
      normalize(d.traits).replace(/[.,;!?]+$/, ""),
    ]),
  );
  return {
    family,
    key,
    kind: record.kind,
    name: d.name,
    base: d.base,
    traits: d.traits,
    terms: terms(d.name + " " + d.base),
  };
}
function holder(world: World, id: string) {
  return (
    safeId(id) && world.entries.some((e) => e.id === id && e.kind !== "item" && e.kind !== "rule")
  );
}
function validateStock(world: World, e: RecordEntry) {
  let total = 0;
  for (const [id, n] of Object.entries(e.holdings ?? {})) {
    check(holder(world, id) && (n === null || (Number.isSafeInteger(n) && n > 0 && n <= 1000000)));
    total += n ?? 1;
  }
  check(!e.unique || total <= 1);
}
// An absent stack is unknown until this particular owner has run out.
function balance(e: RecordEntry, id: string, quantity: number | null) {
  const stock = (e.holdings ??= {});
  if (quantity === 0) {
    delete stock[id];
    if (!e.depleted?.includes(id)) (e.depleted ??= []).push(id);
  } else {
    stock[id] = quantity;
    if (e.depleted) e.depleted = e.depleted.filter((x) => x !== id);
  }
}
function patch(e: RecordEntry, fields: Partial<Fields>) {
  if (fields.name !== undefined) e.name = fields.name;
  if (fields.detail !== undefined) e.detail = fields.detail;
  if (fields.stats !== undefined) e.stats = fields.stats;
  if (fields.place !== undefined) e.place = fields.place;
  if (fields.holdings) {
    for (const [id, n] of Object.entries(fields.holdings)) balance(e, id, n);
  }
}
export function view(world: World): Journal {
  const copy = structuredClone(world);
  for (const e of copy.entries) {
    for (const edit of e.corrections ?? []) patch(e, edit.fields);
    delete e.corrections;
    delete e.secret;
    delete e.depleted;
    delete e.design;
    delete e.designFamily;
    delete e.template;
  }
  return copy;
}
// The player sees corrections immediately. The DM needs balances at the
// checkpoint and the sequence of later edits to replay outstanding turns.
export function memoryView(world: World, unchecked: number[], story: boolean) {
  const baseline = view({
    ...world,
    entries: world.entries.map(({ corrections, ...entry }) => entry),
  });
  return {
    ...baseline,
    entries: baseline.entries.map((entry, i) => ({
      ...entry,
      stats: story ? undefined : entry.stats,
      privateNote: world.entries[i].secret,
      corrections: world.entries[i].corrections?.map(({ at, fields }) => ({
        afterExchange: unchecked.filter((position) => position <= at).length,
        fields: story ? { ...fields, stats: undefined } : fields,
      })),
    })),
  };
}
export function correct(
  world: World,
  id: string,
  fields: Partial<Fields>,
  latest: number,
  checkpoint: number,
): World {
  const w = structuredClone(world);
  const e = w.entries.find((x) => x.id === id);
  check(e && fields && typeof fields === "object" && !Array.isArray(fields));
  for (const [key, v] of Object.entries(fields)) {
    if (key === "holdings") {
      check(e.kind === "item" && v && typeof v === "object" && !Array.isArray(v));
      for (const [k, n] of Object.entries(v))
        check(holder(w, k) && (n === null || (Number.isInteger(n) && n >= 0 && n <= 1000000)));
    } else if (key === "place")
      check(v === "" || w.entries.some((x) => x.id === v && x.kind === "place"));
    else if (key === "name") check(validText(v, 100) && v.trim());
    else check((key === "detail" || key === "stats") && validText(v));
  }
  if (latest > checkpoint) {
    const edits = (e.corrections ??= []);
    edits.push({ at: latest, fields });
    // Repairing an earlier turn must preserve later corrections, including
    // the order of multiple edits made at the same position.
    edits.sort((a, b) => a.at - b.at);
  } else patch(e, fields);
  const edited = view(w).entries.find((x) => x.id === id)!;
  validateStock(w, edited);
  return w;
}

// The DM may describe a pack together. Expand its shared initial stats once.
// Later updates address individual IDs, including the first creature.
const smallCounts =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  );
function countWord(n: number): string {
  return (
    smallCounts[n] ??
    ["", "", "twenty", "thirty", "forty"][Math.floor(n / 10)] +
      (n % 10 ? " " + smallCounts[n % 10] : "")
  );
}
function hasHeadcount({ evidence, count, name, id, design }: Group) {
  // “Scout 12” is a label or score, not evidence for twelve scouts.
  const proof = normalize(evidence)
    .replace(/[*_\x60]/g, "")
    .replaceAll("-", " ");
  const number = new RegExp(
    "(?:^|\\s)(?:" + count + "|" + countWord(count) + ")\\s+([\\p{L} ]+)",
    "u",
  ).exec(proof);
  if (!number) return false;
  const species = normalize(name + " " + (design?.base ?? "") + " " + id).split(/[\s_-]+/);
  return number[1]
    .split(" ")
    .slice(0, 4)
    .some((word) =>
      species.some(
        (base) =>
          base.length > 1 &&
          [
            base,
            base + "s",
            base + "es",
            base.replace(/y$/, "ies"),
            base.replace(/f$/, "ves"),
            base.replace(/man$/, "men"),
          ].includes(word),
      ),
    );
}
function individuals(groups: Group[] = []): Fact[] {
  return groups.flatMap(({ count, ...group }) => {
    check(Number.isInteger(count) && count >= 1 && count <= 40 && safeId(group.id));
    if (!hasHeadcount({ ...group, count })) return [];
    return Array.from({ length: count }, (_, i) => ({
      ...group,
      kind: "monster",
      id: group.id + "-" + (i + 1),
      name: group.name + " " + (i + 1),
    }));
  });
}

// Count a round on its first resolved action. Later turns in the same round
// share that time even if the checker estimates six seconds again.
function elapsed(w: World, r: Report, turn: TurnInfo) {
  const outsideCombat = () =>
    storyElapsed(
      w.clock,
      r.seconds,
      turn.content,
      turn.action ?? "",
      !!r.scene && r.scene !== w.scene,
    );
  if (turn.ruleset !== "d20") {
    if (w.combatRound) w.combatRound = 0;
    return outsideCombat();
  }
  let round = r.combatRound ?? 0;
  check(Number.isInteger(round) && round >= 0 && round <= 1000);
  const past = w.combatRound ?? 0;
  const house = (turn.rule_draft ?? turn.active_rules)?.trim();
  if (
    r.combatRound === undefined &&
    !house &&
    turn.rolls?.some((x) => /\b(attack|strike|damage|melee|ranged)\b/i.test(x.reason))
  )
    round = past || 1;
  w.combatRound = r.combatEnded ? 0 : round || past;
  if (!round) return past ? r.seconds : outsideCombat();
  const advanced = round - (round < past ? 0 : past);
  if (!advanced) return 0;
  return house && r.seconds ? r.seconds : 6 * advanced;
}

// Only the reply can establish that an item left play. A change of pocket,
// a possible action or a player's request never spends a stack.
function confirmedLoss(reply: string, proof: string, itemName: string) {
  const offset = reply.indexOf(proof);
  if (offset < 0) return false;
  const nearby =
    reply
      .slice(0, offset)
      .split(/[.!?;\n]/)
      .at(-1)!
      .slice(-50) + proof;
  if (
    /\b(?:can|could|may|might|would|will|before|unless|if|not|never|still have|unspent|tries to|attempts? to|queued)\b|n['’]t\b/.test(
      nearby,
    )
  )
    return false;
  // A quoted item name alone does not establish consumption.
  if (
    /\bpotion\b/i.test(itemName) &&
    !/\b(?:drinks?|drinking|drank|drunk|drains?|drained|swallows?|swallowed|consumes?|consumed|uses?|used|spends?|spent|empties|shatters?|breaks?|lost|loses?|quaffs?|guzzles?|downs?|administers?|pours?|tips?)\b/.test(
      proof,
    )
  )
    return false;
  if (
    /\b(?:pocket|pockets|pocketed|draws?|stows?|holds?|pulls?|retrieves?|takes? out)\b/.test(
      proof,
    ) &&
    !/\b(?:drinks?|drank|swallows?|consumes?|uses? up|quaffs?)\b/.test(proof)
  )
    return false;
  return true;
}

// Require post-turn counts for all holders the player could edit. A new
// recipient is absent until the exchange commits, so apply their credit.
function repairedMove(item: RecordEntry, position: number, move: Move, prior: World) {
  const corrected = new Set<string>();
  for (const c of item.corrections ?? []) {
    if (c.at !== position) continue;
    for (const [id, amount] of Object.entries(c.fields.holdings ?? {})) {
      if (amount === null) corrected.delete(id);
      else corrected.add(id);
    }
  }
  return (
    !!move.from &&
    corrected.has(move.from) &&
    (!move.to || corrected.has(move.to) || !holder(prior, move.to))
  );
}

// The saved ending flag is authoritative, including when a successor's
// journal catches up. Validate every proposed change before saving it.
export function applyTurn(
  world: World,
  turn: TurnInfo,
  report: Report,
  sources: Reference[] = [],
): World {
  if (!turn.ending && !turn.successor) return applyChanges(world, turn, report, sources);
  return applyEnding(world, turn, report, sources);
}

function applyEnding(world: World, turn: TurnInfo, report: Report, sources: Reference[]) {
  const final = { ...report, combatEnded: true };
  function attempt(changes: Report) {
    try {
      return applyChanges(world, turn, changes, sources);
    } catch (error) {
      if (error instanceof Problem && error.status === 422) return null;
      throw error;
    }
  }
  let result = attempt(final);
  const partial = !result;
  if (!result) {
    // A bad reference in the epilogue must not trap the book forever.
    // Retry on fresh copies, first without custody changes, then with only
    // the hero. Never commit half a transfer or count the last round twice.
    const entries = final.entries.map(({ carriedBy, carriedQuantity, ...e }) => e);
    const core = { ...final, entries, moves: [] };
    const heroOnly = {
      ...core,
      scene: "",
      groups: [],
      entries: entries.filter((e) => e.kind === "hero").map((e) => ({ ...e, place: "" })),
    };
    result =
      attempt(core) ??
      attempt(heroOnly) ??
      applyChanges(world, turn, { ...heroOnly, entries: [] }, sources);
  }
  const hero = result.entries.find((e) => e.kind === "hero");
  if (hero) {
    hero.deceased = true;
    if (partial || hero.source !== turn.turn_id) hero.reviewEnding = true;
    hero.source = turn.turn_id;
    hero.lastSeen = result.clock;
  }
  return result;
}

function advanceClock(w: World, r: Report, turn: TurnInfo) {
  const duration = elapsed(w, r, turn);
  check(Number.isSafeInteger(w.clock + duration));
  w.clock += duration;
}

function verifyEvidence(turn: TurnInfo) {
  const exchange = citation(turn.content + "\n" + (turn.action ?? ""));
  const evidence = (s: string) =>
    check(validText(s, 350) && citation(s).trim() && exchange.includes(citation(s)));
  return evidence;
}

const citation = (s: string) =>
  normalize(s).replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[*_`]/g, "");

function applyInventory(world: World, w: World, turn: TurnInfo, moves: Move[]) {
  const evidence = verifyEvidence(turn);
  const find = (id: string) => w.entries.find((e) => e.id === id);
  // Opening holdings exist before any outgoing moves in this exchange.
  for (const m of moves) {
    evidence(m.evidence);
    const item = find(m.item);
    check(item?.kind === "item" && (m.from || m.to) && m.from !== m.to);
    if (m.from && !m.to && !confirmedLoss(citation(turn.content), citation(m.evidence), item.name))
      continue;
    const stock = (item.holdings ??= {});
    const n = m.quantity;
    check(
      n === null
        ? !m.from && m.to && !Object.hasOwn(stock, m.to)
        : Number.isSafeInteger(n) && n > 0 && n <= 1000000,
    );
    if (m.to) check(holder(w, m.to));
    if (m.from) {
      check(holder(w, m.from) && n !== null);
      const count = stock[m.from];
      if (item.depleted?.includes(m.from) || (count != null && count < n)) {
        check(repairedMove(item, turn.position, m, world));
        if (!m.to || holder(world, m.to)) {
          item.source = turn.turn_id;
          continue;
        }
        // Remove the stale balance before crediting a newly seen holder.
        // The explicit post-turn correction is applied below as usual.
        balance(item, m.from, 0);
      } else if (count != null) {
        balance(item, m.from, count - n);
      } else balance(item, m.from, item.unique ? 0 : null);
    }
    if (m.to) {
      if (stock[m.to] !== null) balance(item, m.to, n === null ? null : (stock[m.to] ?? 0) + n);
    }
    item.source = turn.turn_id;
    validateStock(w, item);
  }
}

// An explicit remaining count is a balance, never an additional spend.
// Leave ambiguous owners, multiple arrow types and actual moves alone.
function recordArrows(w: World, turn: TurnInfo, moves: Move[]) {
  if (
    turn.ruleset !== "d20" ||
    !turn.rolls?.some((roll) => /\b(?:longbow|shortbow|arrow)\b/i.test(roll.reason))
  )
    return;
  const hero = w.entries.find((e) => e.kind === "hero");
  if (!hero) return;
  const arrows = w.entries.filter(
    (e) =>
      e.kind === "item" && /^(?:arrows?|arrows?-\d+)$/.test(e.id) && e.holdings?.[hero.id] != null,
  );
  if (arrows.length !== 1 || moves.some((m) => m.item === arrows[0].id)) return;
  const stock = arrows[0];
  const left = citation(turn.content).match(
    /\byou (?:(?:now |still )?have|(?:hold|stand|remain|finish|end|retreat|move)\b[^.!?]{0,50}?\bwith) (\d+) arrows? (?:left|remaining)\b/,
  );
  const before = stock.holdings?.[hero.id];
  if (!left || before == null || Number(left[1]) >= before) return;
  balance(stock, hero.id, Number(left[1]));
  stock.source = turn.turn_id;
}

function recordArrival(w: World, r: Report, turn: TurnInfo, departure: number) {
  const find = (id: string) => w.entries.find((e) => e.id === id);
  if (r.scene && r.scene !== w.scene) {
    check(find(r.scene)?.kind === "place" && validText(r.observation ?? ""));
    const last = w.visits.at(-1);
    if (last && last.departure == null) last.departure = departure;
    w.scene = r.scene;
    w.visits.push({
      source: turn.turn_id,
      place: r.scene,
      arrival: w.clock,
      observation: r.observation || find(r.scene)!.detail,
    });
  }
}

function applyChanges(world: World, turn: TurnInfo, r: Report, sources: Reference[] = []): World {
  const w = structuredClone(world);
  check(
    r &&
      Array.isArray(r.entries) &&
      Array.isArray(r.moves) &&
      Number.isSafeInteger(r.seconds) &&
      r.seconds >= 0 &&
      r.seconds <= 315360000,
  );
  advanceClock(w, r, turn);
  const evidence = verifyEvidence(turn);
  const find = (id: string) => w.entries.find((x) => x.id === id);
  const gear: Move[] = [];
  const spawned = individuals(r.groups);
  // Group defaults and a member-specific update are different passes.
  // Duplicate defaults or duplicate individual updates remain invalid.
  check(new Set(spawned.map((f) => f.id)).size === spawned.length);
  check(new Set(r.entries.map((f) => f.id)).size === r.entries.length);
  for (const f of spawned) check(!find(f.id));
  for (const f of [...spawned, ...r.entries]) {
    evidence(f.evidence);
    let e = find(f.id);
    // The checker uses an empty string for unchanged fields on a known record.
    const name = f.name === "" && e ? e.name : f.name;
    check(safeId(f.id) && Object.hasOwn(sections, f.kind) && validText(name, 100) && name.trim());
    if (!e) {
      check(f.kind !== "hero" || !w.entries.some((x) => x.kind === "hero"));
      if (f.kind === "item")
        check(
          !w.entries.some(
            (x) =>
              x.kind === "item" && (x.unique || f.unique) && normalize(x.name) === normalize(name),
          ),
        );
      e = {
        id: f.id,
        kind: f.kind as Kind,
        name,
        detail: "",
        stats: "",
        source: turn.turn_id,
      };
      w.entries.push(e);
    }
    check(e.kind === f.kind);
    e.name = name;
    for (const key of ["detail", "stats", "secret"] as const)
      if (f[key] && (key !== "stats" || turn.ruleset !== "story")) {
        check(validText(f[key]));
        e[key] = f[key];
      }
    if (f.kind === "item") {
      if (f.unique) e.unique = true;
      e.holdings ??= {};
      // A later return cannot supply the stock needed for the first gift.
      const firstMove =
        f.carriedBy &&
        r.moves.find((m) => m.item === e.id && (m.from === f.carriedBy || m.to === f.carriedBy));
      if (
        f.carriedBy &&
        !Object.hasOwn(e.holdings, f.carriedBy) &&
        !e.depleted?.includes(f.carriedBy) &&
        (!firstMove || firstMove.to !== f.carriedBy) &&
        (!e.unique || !Object.keys(e.holdings).length)
      ) {
        gear.push({
          item: e.id,
          to: f.carriedBy,
          quantity: f.carriedQuantity === undefined ? 1 : f.carriedQuantity,
          evidence: f.evidence,
        });
      }
    }
    if (f.kind === "rule") {
      const ref = sources.find((s) => normalize(s.topic) === normalize(name) && s.page);
      if (ref) {
        e.reference =
          "https://media.dndbeyond.com/compendium-images/srd/5.2/SRD_CC_v5.2.1.pdf#page=" +
          ref.page;
        e.temporary = false;
      } else if (!e.reference) e.temporary = true;
    }
    if (f.design && templateFor(e, f.design, ""))
      e.design = { name: f.design.name, base: f.design.base, traits: f.design.traits };
    // Only characters have a last known place. Moves determine item custody.
    if (f.place && ["hero", "person", "monster"].includes(e.kind)) e.place = f.place;
    e.source = turn.turn_id;
    e.lastSeen = w.clock;
  }
  for (const e of w.entries) if (e.place) check(find(e.place)?.kind === "place");
  const moves = [...gear, ...r.moves];
  applyInventory(world, w, turn, moves);
  recordArrows(w, turn, moves);
  recordArrival(w, r, turn, world.clock);
  for (const e of w.entries) {
    if (e.corrections) {
      for (const c of e.corrections) if (c.at <= turn.position) patch(e, c.fields);
      e.corrections = e.corrections.filter((c) => c.at > turn.position);
    }
    if (e.kind === "item") validateStock(w, e);
  }
  return w;
}

// Newer observations, corrections and inventory balances always win.
export function mergeDraft(draft: World, current: World): World {
  const w = structuredClone(current);
  const old = structuredClone(draft);
  const ids = new Map<string, string>();
  const reserved = new Set([...w.entries, ...old.entries].map((e) => e.id));
  let next = 1;
  for (const n of w.entries) if (n.lastSeen != null) n.lastSeen += old.clock;
  for (const e of old.entries) {
    const match = w.entries.find(
      (n) =>
        n.kind === e.kind &&
        (e.kind === "hero" ||
          (normalize(n.name) === normalize(e.name) &&
            (n.id === e.id || e.kind === "place" || e.kind === "item"))),
    );
    let id = match?.id ?? e.id;
    if (!match && w.entries.some((n) => n.id === id)) {
      do {
        id = "past-" + next++;
      } while (reserved.has(id));
      reserved.add(id);
    }
    ids.set(e.id, id);
  }
  for (const e of old.entries) {
    e.id = ids.get(e.id)!;
    if (w.entries.some((n) => n.id === e.id)) continue;
    // A discarded draft holder may share an ID with an unrelated live character.
    if (e.depleted) e.depleted = e.depleted.flatMap((id) => ids.get(id) ?? []);
    if (e.place) e.place = ids.get(e.place);
    if (e.holdings)
      e.holdings = Object.fromEntries(
        Object.entries(e.holdings).map(([id, v]) => [ids.get(id) ?? id, v]),
      );
    w.entries.push(e);
  }
  const earlier = old.visits.map((v) => ({ ...v, place: ids.get(v.place) ?? v.place }));
  const last = earlier.at(-1);
  if (w.visits.length) {
    if (last && last.departure == null) last.departure = old.clock;
    for (const v of w.visits) {
      v.arrival += old.clock;
      if (v.departure != null) v.departure += old.clock;
    }
  } else if (old.scene) w.scene = ids.get(old.scene);
  if (!current.clock && !current.entries.length) w.combatRound = old.combatRound;
  w.clock += old.clock;
  w.visits = [...earlier, ...w.visits];
  return w;
}
