import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyWorld, storyTime } from "../lib/journal";
import { applyTurn, view, correct, templateFor, mergeDraft, memoryView } from "../lib/world";
const turn = {
  turn_id: "t1",
  position: 1,
  content: "Mara the keeper meets Finn in the vault. Finn carries two potions.",
  ruleset: "d20" as const,
};
const start = () =>
  applyTurn(emptyWorld(), turn, {
    entries: [
      { id: "hero", kind: "hero", name: "Finn", evidence: "Finn" },
      {
        id: "mara",
        name: "Mara",
        kind: "person",
        detail: "Keeper",
        secret: "A hidden latch",
        evidence: "Mara",
      },
      { id: "vault", name: "Vault", kind: "place", evidence: "vault" },
      { id: "potion", name: "Potion", kind: "item", place: "hero", evidence: "potions" },
    ],
    moves: [{ item: "potion", to: "hero", quantity: 2, evidence: "two potions" }],
    scene: "vault",
    seconds: 42900,
  });
const transfer = {
  entries: [],
  moves: [{ item: "potion", from: "hero", to: "mara", quantity: 1, evidence: "Mara accepts" }],
  seconds: 600,
};
const handoff = { ...turn, turn_id: "t2", position: 2, content: "Mara accepts the potion." };
test("the hero discovers the keeper without the hidden latch and hands over one potion", () => {
  const first = start();
  assert.equal(JSON.stringify(view(first)).includes("hidden latch"), false);
  const result = applyTurn(first, handoff, transfer);
  assert.deepEqual(result.entries.find((x) => x.id === "potion")?.holdings, { hero: 1, mara: 1 });
  assert.equal(storyTime(result.clock), "Day 1 · 12:05 PM");
  assert.equal(result.visits.length, 1);
  assert.equal(storyTime(first.clock), "Day 1 · 11:55 AM");
});
test("reject an impossible transfer or unsupported evidence without changing inventory", () => {
  const w = start();
  assert.throws(() =>
    applyTurn(w, handoff, { ...transfer, moves: [{ ...transfer.moves[0], quantity: 3 }] }),
  );
  assert.throws(() => applyTurn(w, { ...handoff, content: "Mara refuses." }, transfer));
  assert.deepEqual(w.entries.find((x) => x.id === "potion")?.holdings, { hero: 2 });
});
test("DM sees when a balance correction belongs between unchecked exchanges", () => {
  const fields = { holdings: { hero: 3 } };
  for (const at of [2, 3]) {
    const w = correct(start(), "potion", fields, at, 1);
    const record = memoryView(w, [2, 3], false).entries.find((e) => e.id === "potion");
    assert.deepEqual(record?.holdings, { hero: 2 });
    assert.deepEqual(record?.corrections, [{ afterExchange: at - 1, fields }]);
    assert.deepEqual(view(w).entries.find((e) => e.id === "potion")?.holdings, fields.holdings);
    assert.equal(JSON.stringify(record).includes('"at"'), false);
  }
});
test("an edit after a delayed handoff overrides the hero count and preserves Mara’s potion", () => {
  const w = correct(start(), "potion", { holdings: { hero: 3 } }, 2, 1);
  const result = applyTurn(w, handoff, transfer);
  assert.deepEqual(result.entries.find((x) => x.id === "potion")?.holdings, { hero: 3, mara: 1 });
  assert.deepEqual(mergeDraft(start(), result).entries.find((x) => x.id === "potion")?.holdings, {
    hero: 3,
    mara: 1,
  });
});
test("a newly met trader can hand over a potion of an already known type", () => {
  const next = applyTurn(
    start(),
    { ...handoff, content: "A trader gives you a potion." },
    {
      entries: [{ id: "trader", kind: "person", name: "Trader", evidence: "trader" }],
      moves: [
        { item: "potion", from: "trader", to: "hero", quantity: 1, evidence: "gives you a potion" },
      ],
      seconds: 0,
    },
  );
  assert.deepEqual(next.entries.find((x) => x.id === "potion")?.holdings, {
    hero: 3,
    trader: null,
  });
});
test("reconstruction remaps an old room when a new person uses the same ID", () => {
  const later = applyTurn(
    emptyWorld(),
    { ...handoff, content: "Vault is a sailor." },
    {
      entries: [{ id: "vault", kind: "person", name: "Vault", evidence: "sailor" }],
      seconds: 60,
      moves: [],
    },
  );
  const merged = mergeDraft(start(), later);
  const room = merged.entries.find((e) => e.kind === "place");
  assert.equal(room?.name, "Vault");
  assert.notEqual(room?.id, "vault");
  assert.equal(merged.visits[0].place, room?.id);
  assert.equal(merged.scene, room?.id);
  assert.equal(merged.entries.find((e) => e.id === "vault")?.lastSeen, 42960);
});
test("a spent stack cannot fund a later transfer", () => {
  const empty = applyTurn(start(), handoff, {
    ...transfer,
    moves: [{ ...transfer.moves[0], quantity: 2 }],
  });
  assert.throws(() => applyTurn(empty, { ...handoff, position: 3, turn_id: "t3" }, transfer));
});
test("a second visit leaves the earlier observation and story clock intact", () => {
  const docks = applyTurn(
    start(),
    { ...turn, position: 2, turn_id: "t2", content: "At the docks." },
    {
      entries: [{ id: "docks", kind: "place", name: "Docks", evidence: "docks" }],
      seconds: 600,
      scene: "docks",
      moves: [],
    },
  );
  const back = applyTurn(
    docks,
    { ...turn, position: 3, turn_id: "t3", content: "Mara is gone." },
    { entries: [], seconds: 18000, scene: "vault", observation: "Mara is gone.", moves: [] },
  );
  assert.equal(back.visits[0].departure, 42900);
  assert.equal(back.visits[2].arrival, 61500);
  assert.equal(back.visits[2].observation, "Mara is gone.");
});
test("a reusable variant excludes injuries, names and private details", () => {
  const design = {
    kind: "monster" as const,
    name: "The Warden",
    id: "warden",
    detail: "Injured",
    stats: "HP 2/9",
    secret: "key",
    source: "t1",
  };
  const asset = templateFor(
    design,
    { name: "Bell Zombie", base: "Zombie", traits: "Hunts by sound" },
    "d20:5.2.1",
  );
  assert.equal(asset?.name, "Bell Zombie");
  assert.doesNotMatch(JSON.stringify(asset), /Injured|Warden|HP 2|secret/);
  assert.equal(templateFor(design, null, "d20:5.2.1"), null);
});
