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
};
type Move = { item: string; from?: string; to?: string; quantity: number | null; evidence: string };
export type Report = {
  entries: Fact[];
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
function patch(e: RecordEntry, fields: Partial<Fields>) {
  if (fields.name !== undefined) e.name = fields.name;
  if (fields.detail !== undefined) e.detail = fields.detail;
  if (fields.stats !== undefined) e.stats = fields.stats;
  if (fields.place !== undefined) e.place = fields.place;
  if (fields.holdings) {
    const stock = (e.holdings ??= {});
    for (const [id, n] of Object.entries(fields.holdings)) {
      if (n === 0) delete stock[id];
      else stock[id] = n;
    }
  }
}
export function view(world: World): Journal {
  const copy = structuredClone(world);
  for (const e of copy.entries) {
    for (const edit of e.corrections ?? []) patch(e, edit.fields);
    delete e.corrections;
    delete e.secret;
    delete e.design;
    delete e.designFamily;
    delete e.template;
  }
  return copy;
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
  if (latest > checkpoint) (e.corrections ??= []).push({ at: latest, fields });
  else patch(e, fields);
  const edited = view(w).entries.find((x) => x.id === id)!;
  validateStock(w, edited);
  return w;
}

export function applyTurn(
  world: World,
  turn: TurnInfo,
  r: Report,
  sources: Reference[] = [],
): World {
  const w = structuredClone(world);
  check(
    r &&
      Array.isArray(r.entries) &&
      Array.isArray(r.moves) &&
      Number.isSafeInteger(r.seconds) &&
      r.seconds >= 0 &&
      r.seconds <= 315360000,
  );
  check(Number.isSafeInteger(w.clock + r.seconds));
  w.clock += r.seconds;
  const citation = (s: string) =>
    normalize(s).replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[*_`]/g, "");
  const exchange = citation(turn.content + "\n" + (turn.action ?? ""));
  const evidence = (s: string) =>
    check(validText(s, 350) && citation(s).trim() && exchange.includes(citation(s)));
  const find = (id: string) => w.entries.find((x) => x.id === id);
  const changed = new Set<string>();
  for (const f of r.entries) {
    evidence(f.evidence);
    check(
      safeId(f.id) &&
        Object.hasOwn(sections, f.kind) &&
        validText(f.name, 100) &&
        f.name.trim() &&
        !changed.has(f.id),
    );
    changed.add(f.id);
    let e = find(f.id);
    if (!e) {
      check(f.kind !== "hero" || !w.entries.some((x) => x.kind === "hero"));
      if (f.kind === "item")
        check(
          !w.entries.some(
            (x) =>
              x.kind === "item" &&
              (x.unique || f.unique) &&
              normalize(x.name) === normalize(f.name),
          ),
        );
      e = {
        id: f.id,
        kind: f.kind as Kind,
        name: f.name,
        detail: "",
        stats: "",
        source: turn.turn_id,
      };
      w.entries.push(e);
    }
    check(e.kind === f.kind);
    e.name = f.name;
    for (const key of ["detail", "stats", "secret"] as const)
      if (f[key] && (key !== "stats" || turn.ruleset !== "story")) {
        check(validText(f[key]));
        e[key] = f[key];
      }
    if (f.kind === "item") {
      if (f.unique) e.unique = true;
      e.holdings ??= {};
    }
    if (f.kind === "rule") {
      const ref = sources.find((s) => normalize(s.topic) === normalize(f.name) && s.page);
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
  for (const m of r.moves) {
    evidence(m.evidence);
    const item = find(m.item);
    check(item?.kind === "item" && (m.from || m.to) && m.from !== m.to);
    const stock = (item.holdings ??= {});
    const n = m.quantity;
    check(
      n === null
        ? !m.from && m.to && !Object.hasOwn(stock, m.to)
        : Number.isSafeInteger(n) && n > 0 && n <= 1000000,
    );
    if (m.from) {
      check(holder(w, m.from) && n !== null);
      // A known stack that reached zero is gone. On first discovery the
      // story can establish a handoff even when the prior balance is unknown.
      check(Object.hasOwn(stock, m.from) || !world.entries.some((e) => e.id === m.item));
      const count = stock[m.from];
      if (count != null) {
        check(count >= n);
        if (count === n) delete stock[m.from];
        else stock[m.from] = count - n;
      } else if (item.unique) delete stock[m.from];
      else stock[m.from] = null;
    }
    if (m.to) {
      check(holder(w, m.to));
      if (stock[m.to] !== null) stock[m.to] = n === null ? null : (stock[m.to] ?? 0) + n;
    }
    item.source = turn.turn_id;
    validateStock(w, item);
  }
  if (r.scene && r.scene !== w.scene) {
    check(find(r.scene)?.kind === "place" && validText(r.observation ?? ""));
    const last = w.visits.at(-1);
    if (last && last.departure == null) last.departure = world.clock;
    w.scene = r.scene;
    w.visits.push({
      source: turn.turn_id,
      place: r.scene,
      arrival: w.clock,
      observation: r.observation || find(r.scene)!.detail,
    });
  }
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
  for (const e of old.entries) {
    const match = w.entries.find(
      (n) =>
        n.id === e.id ||
        (n.kind === e.kind && (n.kind === "hero" || normalize(n.name) === normalize(e.name))),
    );
    ids.set(e.id, match?.id ?? e.id);
  }
  for (const e of old.entries) {
    if (w.entries.some((n) => n.id === ids.get(e.id))) continue;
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
    for (const e of w.entries)
      if (!old.entries.includes(e) && e.lastSeen != null) e.lastSeen += old.clock;
  } else if (old.scene) w.scene = ids.get(old.scene);
  w.clock += old.clock;
  w.visits = [...earlier, ...w.visits];
  return w;
}
