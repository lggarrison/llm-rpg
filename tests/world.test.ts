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
test("a later discovery can add a detail without repeating the established name", () => {
  const hidden = start();
  assert.doesNotMatch(JSON.stringify(view(hidden)), /hidden latch/);
  const reveal = { ...handoff, content: "Mara shows you a hidden latch." };
  const report = {
    entries: [
      {
        id: "mara",
        kind: "person",
        name: "",
        detail: "Keeper who showed you a hidden latch",
        evidence: "a hidden latch",
      },
    ],
    moves: [],
    seconds: 5,
  };
  assert.throws(() => applyTurn(emptyWorld(), reveal, report));
  const shown = view(applyTurn(hidden, reveal, report));
  const keeper = shown.entries.find((e) => e.id === "mara");
  assert.equal(keeper?.name, "Mara");
  assert.match(keeper!.detail, /hidden latch/);
  assert.equal(keeper?.source, "t2");
  assert.equal(Object.hasOwn(keeper!, "secret"), false);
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
test("a delayed handoff, correction and drink leave one potion each", () => {
  const afterEdit = correct(start(), "potion", { holdings: { hero: 2 } }, 2, 1);
  const caughtUp = applyTurn(afterEdit, handoff, transfer);
  const afterDrink = applyTurn(
    caughtUp,
    { ...turn, position: 3, turn_id: "t3", content: "You drink one potion." },
    {
      entries: [],
      seconds: 6,
      moves: [{ item: "potion", from: "hero", quantity: 1, evidence: "drink one potion" }],
    },
  );
  assert.deepEqual(afterDrink.entries.find((e) => e.id === "potion")?.holdings, {
    hero: 1,
    mara: 1,
  });
  assert.equal(afterDrink.clock, 43506);
});
test("a unique sword can be left in a room and reclaimed but never duplicated", () => {
  const w = applyTurn(
    start(),
    { ...handoff, content: "Finn finds the Dawnblade." },
    {
      combatRound: 0,
      entries: [
        { kind: "item", id: "blade", name: "Dawnblade", unique: true, evidence: "the Dawnblade" },
      ],
      moves: [{ item: "blade", to: "hero", quantity: 1, evidence: "finds the Dawnblade" }],
      seconds: 0,
    },
  );
  const dropped = applyTurn(
    w,
    { ...turn, position: 3, turn_id: "t3", content: "Finn leaves it inside the vault." },
    {
      entries: [],
      seconds: 5,
      moves: [
        { item: "blade", from: "hero", to: "vault", quantity: 1, evidence: "leaves it inside" },
      ],
    },
  );
  const take = { ...turn, position: 4, turn_id: "t4", content: "Finn takes the Dawnblade." };
  const move = { item: "blade", to: "hero", quantity: 1, evidence: "takes the Dawnblade" };
  assert.throws(() => applyTurn(dropped, take, { seconds: 0, entries: [], moves: [move] }));
  assert.throws(() =>
    applyTurn(dropped, take, {
      seconds: 0,
      entries: [{ kind: "item", id: "second", name: "Dawnblade", evidence: "the Dawnblade" }],
      moves: [],
    }),
  );
  const taken = applyTurn(dropped, take, {
    seconds: 5,
    entries: [],
    moves: [{ ...move, from: "vault" }],
  });
  assert.deepEqual(taken.entries.find((e) => e.id === "blade")?.holdings, { hero: 1 });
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
test("discarding a draft trader also discards their empty stack before a new trader reuses the ID", () => {
  const draft = applyTurn(start(), handoff, transfer);
  const returned = applyTurn(
    draft,
    { ...turn, turn_id: "t3", position: 3, content: "Mara returns the potion." },
    {
      entries: [],
      seconds: 0,
      moves: [{ item: "potion", from: "mara", to: "hero", quantity: 1, evidence: "Mara returns" }],
    },
  );
  assert.deepEqual(returned.entries.find((e) => e.id === "potion")?.depleted, ["mara"]);
  returned.entries = returned.entries.filter((e) => e.id !== "mara");
  const later = applyTurn(
    emptyWorld(),
    { ...turn, turn_id: "t4", position: 4, content: "A trader named Maran." },
    {
      entries: [{ id: "mara", kind: "person", name: "Maran", evidence: "named Maran" }],
      seconds: 0,
      moves: [],
    },
  );
  const merged = mergeDraft(returned, later);
  const gift = applyTurn(
    merged,
    { ...turn, position: 5, turn_id: "t5", content: "Maran gives you a potion." },
    {
      entries: [],
      seconds: 0,
      moves: [{ item: "potion", from: "mara", to: "hero", quantity: 1, evidence: "Maran gives" }],
    },
  );
  assert.equal(gift.entries.find((e) => e.id === "potion")?.holdings?.hero, 3);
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

test("pocketing, drawing and attempted use never spend a potion", () => {
  const held = applyTurn(start(), handoff, transfer);
  for (const content of [
    "Mara pockets the potion.",
    "Mara pulls out the potion.",
    "Mara does not drink the potion.",
    "Mara can drink the potion next round.",
  ]) {
    const w = applyTurn(
      held,
      { ...turn, action: "drink potion", content },
      {
        entries: [],
        seconds: 0,
        moves: [{ item: "potion", from: "mara", quantity: 1, evidence: content }],
      },
    );
    assert.deepEqual(w.entries.find((e) => e.id === "potion")?.holdings, { hero: 1, mara: 1 });
  }
  const drunk = applyTurn(
    held,
    { ...turn, content: "Mara drinks the potion and recovers." },
    {
      entries: [],
      seconds: 0,
      moves: [{ item: "potion", from: "mara", quantity: 1, evidence: "Mara drinks the potion" }],
    },
  );
  assert.deepEqual(drunk.entries.find((e) => e.id === "potion")?.holdings, { hero: 1 });
});
test("one creature design creates distinct combatants, gear and a six-second combat tick", () => {
  const group = applyTurn(
    start(),
    { ...handoff, content: "Three raiders emerge. You wear scale mail and carry a greatsword." },
    {
      groups: [
        {
          id: "raider",
          name: "Raider",
          count: 3,
          stats: "27/27 HP",
          detail: "",
          place: "vault",
          evidence: "Three raiders",
          design: null,
        },
      ],
      entries: [
        {
          id: "mail",
          kind: "item",
          name: "Scale mail",
          carriedBy: "hero",
          evidence: "wear scale mail",
        },
        {
          id: "blade",
          kind: "item",
          name: "Greatsword",
          carriedBy: "hero",
          evidence: "carry a greatsword",
        },
      ],
      moves: [],
      seconds: 0,
    },
  );
  const attack = applyTurn(
    group,
    {
      ...handoff,
      position: 3,
      turn_id: "t3",
      content: "The second raider drops to 24/27 HP. You wield the greatsword.",
      rolls: [{ reason: "Raider attack" }, { reason: "Greatsword damage" }],
    },
    {
      entries: [
        { id: "raider-2", kind: "monster", name: "", stats: "24/27 HP", evidence: "24/27 HP" },
        {
          id: "blade",
          kind: "item",
          name: "Greatsword",
          carriedBy: "hero",
          evidence: "wield the greatsword",
        },
      ],
      seconds: 0,
      moves: [],
    },
  );
  assert.deepEqual(
    attack.entries.filter((e) => e.kind === "monster").map((e) => [e.name, e.stats]),
    [
      ["Raider 1", "27/27 HP"],
      ["Raider 2", "24/27 HP"],
      ["Raider 3", "27/27 HP"],
    ],
  );
  for (const name of ["blade", "mail"])
    assert.deepEqual(attack.entries.find((e) => e.id === name)?.holdings, { hero: 1 });
  assert.equal(attack.clock, 42906);
  assert.equal(storyTime(attack.clock), "Day 1 · 11:55:06 AM");
  assert.equal(
    applyTurn(
      attack,
      { ...turn, rolls: [{ reason: "Initiative" }] },
      { entries: [], seconds: 0, moves: [] },
    ).clock,
    attack.clock,
  );
});

test("split a combat round across turns, count a new round once and track ammunition quantities", () => {
  const attack = {
    ...turn,
    position: 4,
    content: "The raider hits. You carry 20 arrows.",
    rolls: [{ reason: "Raider attack" }],
  };
  const a = applyTurn(start(), attack, {
    combatRound: 1,
    seconds: 6,
    entries: [
      {
        kind: "item",
        id: "arrows",
        name: "Arrows",
        evidence: "20 arrows",
        carriedBy: "hero",
        carriedQuantity: 20,
      },
    ],
    moves: [],
  });
  const continued = applyTurn(
    a,
    { ...attack, position: 5 },
    { combatRound: 1, seconds: 6, entries: [], moves: [] },
  );
  assert.equal(continued.clock, a.clock);
  assert.deepEqual(a.entries.find((e) => e.id === "arrows")?.holdings, { hero: 20 });
  const next = applyTurn(
    continued,
    { ...attack, position: 6 },
    { combatRound: 2, seconds: 0, entries: [], moves: [] },
  );
  assert.equal(next.clock, a.clock + 6);
  assert.equal(next.combatRound, 2);
  const quiet = applyTurn(
    next,
    { ...turn, position: 7 },
    { combatRound: 2, combatEnded: true, seconds: 0, entries: [], moves: [] },
  );
  assert.equal(quiet.clock, next.clock);
  assert.equal(quiet.combatRound, 0);
});

test("Open d20 counts three rounds once each and respects an explicit house duration", () => {
  const base = start();
  const played = { combatRound: 3, seconds: 1, entries: [], moves: [] };
  assert.equal(applyTurn(base, turn, played).clock, base.clock + 18);
  assert.equal(
    applyTurn(
      base,
      { ...turn, active_rules: "Each round lasts 10 seconds." },
      { ...played, seconds: 30 },
    ).clock,
    base.clock + 30,
  );
  const between = applyTurn(base, { ...turn, ruleset: "story" }, played);
  assert.equal(between.clock, base.clock + 1);
});

test("a complete correction repairs a rejected handoff and the next turn can spend the goods", () => {
  const w = correct(start(), "potion", { holdings: { hero: 1 } }, 1, 1);
  const both = { ...transfer, moves: [{ ...transfer.moves[0], quantity: 2 }] };
  const fields = { holdings: { hero: 0, mara: 2 } };
  const retry = (world: typeof w) => applyTurn(world, handoff, both);
  assert.throws(() => retry(w));
  assert.throws(() => retry(correct(w, "potion", { holdings: { hero: 0 } }, 2, 1)));
  assert.throws(() => retry(correct(w, "potion", fields, 3, 1)));
  const corrected = correct(w, "potion", fields, 2, 1);
  const repaired = retry(corrected);
  const potion = repaired.entries.find((e) => e.id === "potion")!;
  assert.deepEqual(potion.holdings, { mara: 2 });
  assert.equal(potion.corrections?.length, 0);
  assert.equal(repaired.clock, w.clock + 600);
  const next = applyTurn(
    repaired,
    { ...turn, position: 3, turn_id: "t3", content: "Mara drinks one potion." },
    {
      entries: [],
      moves: [{ item: "potion", from: "mara", quantity: 1, evidence: "Mara drinks" }],
      seconds: 5,
    },
  );
  assert.deepEqual(next.entries.find((e) => e.id === "potion")?.holdings, { mara: 1 });
  assert.equal(next.clock, w.clock + 605);
});
test("new pack members accept one individual wound in their opening exchange", () => {
  const opening = {
    ...turn,
    content: "Three raiders appear. Your arrow wounds the first for 4 damage.",
  };
  const group = {
    id: "raider",
    name: "Raider",
    count: 3,
    stats: "14/14 HP",
    evidence: "Three raiders",
    design: { name: "Raider", base: "Raider", traits: "14 HP" },
  };
  const injury = {
    id: "raider-1",
    kind: "monster",
    name: "",
    stats: "10/14 HP",
    evidence: "wounds the first",
  };
  const report = { groups: [group], entries: [injury], moves: [], seconds: 6 };
  const result = applyTurn(emptyWorld(), opening, report);
  assert.deepEqual(
    result.entries.map((e) => [e.name, e.stats]),
    [
      ["Raider 1", "10/14 HP"],
      ["Raider 2", "14/14 HP"],
      ["Raider 3", "14/14 HP"],
    ],
  );
  assert.equal(result.entries[0].design?.traits, "14 HP");
  assert.throws(() => applyTurn(emptyWorld(), opening, { ...report, entries: [injury, injury] }));
  assert.throws(() => applyTurn(emptyWorld(), opening, { ...report, groups: [group, group] }));
  assert.throws(() =>
    applyTurn(emptyWorld(), opening, { ...report, entries: [{ ...injury, kind: "item" }] }),
  );
});
test("fall damage after a ten-minute walk does not start combat", () => {
  const result = applyTurn(
    start(),
    {
      ...handoff,
      content: "After ten minutes you fall into a pit.",
      rolls: [{ reason: "Fall damage" }],
    },
    { entries: [], moves: [], combatRound: 0, seconds: 600 },
  );
  assert.equal(result.clock, 43500);
  assert.equal(result.combatRound, 0);
});
test("gear established before an immediate handoff is counted once", () => {
  const opening = { ...turn, content: "You carry two flasks. Mara accepts one." };
  const entries = [
    {
      id: "flask",
      kind: "item",
      name: "Flask",
      carriedBy: "hero",
      carriedQuantity: 2,
      evidence: "two flasks",
    },
  ];
  const send = { item: "flask", from: "hero", to: "mara", quantity: 1, evidence: "Mara accepts" };
  for (const moves of [
    [send],
    [{ item: "flask", to: "hero", quantity: 2, evidence: "two flasks" }, send],
  ]) {
    const w = applyTurn(start(), opening, { entries, moves, seconds: 0 });
    assert.deepEqual(w.entries.find((e) => e.id === "flask")?.holdings, { hero: 1, mara: 1 });
  }
  const pass = applyTurn(start(), opening, {
    entries: [{ ...entries[0], carriedBy: "mara", carriedQuantity: 1 }],
    moves: [send],
    seconds: 0,
  });
  assert.deepEqual(pass.entries.find((e) => e.id === "flask")?.holdings, { hero: null, mara: 1 });
});

test("a repair made during a backlog is ordered before a newer inventory edit", () => {
  const w = correct(start(), "potion", { holdings: { hero: 1 } }, 1, 1);
  const later = correct(w, "potion", { holdings: { mara: 1 } }, 3, 1);
  const repair = correct(later, "potion", { holdings: { hero: 0, mara: 2 } }, 2, 1);
  assert.deepEqual(view(repair).entries.find((e) => e.id === "potion")?.holdings, { mara: 1 });
  const fixed = applyTurn(repair, handoff, {
    ...transfer,
    moves: [{ ...transfer.moves[0], quantity: 2 }],
  });
  assert.deepEqual(fixed.entries.find((e) => e.id === "potion")?.holdings, { mara: 2 });
  const latest = applyTurn(
    fixed,
    { ...turn, position: 3, turn_id: "t3" },
    { entries: [], moves: [], seconds: 0 },
  );
  assert.deepEqual(latest.entries.find((e) => e.id === "potion")?.holdings, { mara: 1 });
});

test("repair a transfer to a newly discovered holder using the sender's post-turn count", () => {
  const world = correct(start(), "potion", { holdings: { hero: 1 } }, 1, 1);
  const give = { ...handoff, content: "Rowan accepts both potions." };
  const report = {
    entries: [{ kind: "person", id: "rowan", name: "Rowan", evidence: "Rowan accepts" }],
    moves: [{ item: "potion", from: "hero", to: "rowan", quantity: 2, evidence: "Rowan accepts" }],
    seconds: 0,
  };
  assert.throws(() => applyTurn(world, give, report));
  assert.throws(() =>
    applyTurn(correct(world, "potion", { holdings: { hero: 0 } }, 3, 1), give, report),
  );
  const repaired = applyTurn(
    correct(world, "potion", { holdings: { hero: 0 } }, 2, 1),
    give,
    report,
  );
  assert.deepEqual(repaired.entries.find((e) => e.id === "potion")?.holdings, { rowan: 2 });
});

test("a return later in the exchange does not erase the original opening stock", () => {
  const opening = {
    ...turn,
    content: "You carry two flasks. Mara accepts both, then hands one back.",
  };
  const report = {
    entries: [
      {
        id: "flask",
        kind: "item",
        name: "Flask",
        carriedBy: "hero",
        carriedQuantity: 2,
        evidence: "two flasks",
      },
    ],
    moves: [
      { item: "flask", from: "hero", to: "mara", quantity: 2, evidence: "Mara accepts both" },
      { item: "flask", from: "mara", to: "hero", quantity: 1, evidence: "hands one back" },
    ],
    seconds: 0,
  };
  const result = applyTurn(start(), opening, report);
  assert.deepEqual(result.entries.find((e) => e.id === "flask")?.holdings, { hero: 1, mara: 1 });
});

test("initiative scores cannot multiply a three-creature pack", () => {
  const reply = {
    ...turn,
    action: "Three raiders charge.",
    content: "Initiative: Ash 11, Oak 12, Elm 10. Ash is wounded. The sword deals 11 damage.",
  };
  const groups = [
    { id: "raider", name: "Raider", count: 3, evidence: "Three raiders" },
    { id: "injured", name: "Raider", count: 11, evidence: "11 damage" },
    ...["Ash", "Oak", "Elm"].map((name, i) => ({
      id: "raider-" + name.toLowerCase(),
      name,
      count: [11, 12, 10][i],
      evidence: name + " " + [11, 12, 10][i],
    })),
  ];
  const entries = [
    { id: "raider-1", kind: "monster", name: "Ash", stats: "6/8 HP", evidence: "Ash is wounded" },
  ];
  const found = applyTurn(emptyWorld(), reply, { entries, groups, moves: [], seconds: 0 });
  assert.deepEqual(
    found.entries.map((e) => e.name),
    ["Ash", "Raider 2", "Raider 3"],
  );
  assert.equal(found.entries[0].stats, "6/8 HP");
  const large = applyTurn(
    emptyWorld(),
    { ...turn, content: "12 raiders approach." },
    {
      entries: [],
      moves: [],
      seconds: 0,
      groups: [{ ...groups[0], count: 12, evidence: "12 raiders" }],
    },
  );
  assert.equal(large.entries.length, 12);
});
test("an established arrival time overrides an incorrect travel estimate without changing combat or hypothetical times", () => {
  const w = { ...start(), clock: 8 * 3600 + 45 * 60 };
  const reply = {
    ...turn,
    action: "We walk to the harbor, arriving at 9:00 AM.",
    content: "At nine, you enter the harbor.",
  };
  const changes = {
    entries: [{ id: "harbor", kind: "place", name: "Harbor", evidence: "the harbor" }],
    scene: "harbor",
    moves: [],
    seconds: 1800,
    combatRound: 0,
  };
  const arrived = applyTurn(w, reply, changes);
  assert.equal(arrived.clock, 9 * 3600);
  assert.equal(arrived.visits.at(-1)?.arrival, 9 * 3600);
  const idle = { entries: [], moves: [], seconds: 0, combatRound: 0 };
  assert.equal(
    applyTurn(w, { ...reply, content: "You could arrive at 9:00 AM. Will you go?" }, idle).clock,
    w.clock,
  );
  assert.equal(
    applyTurn(w, { ...reply, content: "The ferry leaves at 9:00 AM." }, { ...idle, seconds: 5 })
      .clock,
    w.clock + 5,
  );
  assert.equal(
    applyTurn(w, { ...reply, content: "At 9:00 AM the fight starts." }, { ...idle, combatRound: 1 })
      .clock,
    w.clock + 6,
  );
  assert.equal(
    applyTurn(
      { ...w, clock: 23 * 3600 + 55 * 60 },
      { ...turn, content: "It is now 12:05 AM." },
      { ...idle, seconds: 90 },
    ).clock,
    86400 + 300,
  );
});
test("a confirmed ending survives invalid secondary changes without inventing a transfer", () => {
  const w = { ...start(), combatRound: 2 };
  const death = {
    ...handoff,
    ending: true,
    content:
      "Round 3. You die at the gate. The raiders flee with the spoils.\n\n## Epilogue\n\nThe gate stands.",
  };
  const changes = {
    entries: [
      {
        kind: "hero",
        id: "hero",
        name: "",
        stats: "0/12 HP, dead",
        evidence: "You die at the gate",
      },
    ],
    moves: [
      { item: "potion", quantity: 1, from: "hero", to: "unknown-raider", evidence: "raiders flee" },
    ],
    combatRound: 3,
    seconds: 0,
  };
  assert.throws(() => applyTurn(w, { ...death, ending: false }, changes));
  const result = applyTurn(w, death, changes);
  assert.equal(result.combatRound, 0);
  assert.equal(result.clock, w.clock + 6);
  const hero = result.entries.find((e) => e.kind === "hero")!;
  assert.equal(hero.stats, "0/12 HP, dead");
  assert.equal(hero.deceased, true);
  assert.equal(hero.reviewEnding, true);
  assert.deepEqual(result.entries.find((e) => e.kind === "item")!.holdings, { hero: 2 });
  const valid = applyTurn(w, death, {
    ...changes,
    moves: transfer.moves.map((m) => ({ ...m, evidence: "raiders flee" })),
  });
  assert.equal(valid.entries.find((e) => e.kind === "hero")?.reviewEnding, undefined);
  assert.deepEqual(valid.entries.find((e) => e.id === "potion")!.holdings, { hero: 1, mara: 1 });
  const missing = applyTurn(
    w,
    { ...death, ending: false, successor: true },
    { ...changes, entries: [{ ...changes.entries[0], evidence: "unrelated quotation" }] },
  );
  assert.equal(missing.entries.find((e) => e.kind === "hero")?.deceased, true);
  assert.equal(missing.combatRound, 0);
});

test("a confirmed opening time without AM or PM uses the matching time in the pitch", () => {
  const report = { seconds: 0, entries: [], moves: [] };
  for (const [period, seconds] of [
    ["AM", 31500],
    ["PM", 74700],
  ] as const) {
    const opening = {
      ...turn,
      content: "At 8:45, you are at the inn.",
      action: "At 8:45 " + period + " I am staying at the inn.",
    };
    assert.equal(applyTurn(emptyWorld(), opening, report).clock, seconds);
    assert.equal(
      applyTurn(emptyWorld(), { ...opening, content: "At 8:30, you are at the inn." }, report)
        .clock,
      0,
    );
  }
});

test("a confirmed scene heading sets the current time even if the checker reports a pause", () => {
  const world = { ...start(), clock: 32400 };
  const exchange = {
    ...turn,
    content: "**9:15 AM — Watch room**\n\nYou set down the ledger.",
    action: "It is 9:15 AM. Pause here.",
  };
  const report = { entries: [], moves: [], seconds: 0 };
  assert.equal(applyTurn(world, exchange, report).clock, 33300);
  assert.equal(
    applyTurn(world, { ...exchange, content: "**9:15 AM.** You close the ledger." }, report).clock,
    33300,
  );
  assert.equal(
    applyTurn(world, { ...exchange, content: "You could leave at 9:15 AM." }, report).clock,
    32400,
  );
});
test("a stated arrow balance after shooting is applied once to the hero alone", () => {
  const w = applyTurn(
    start(),
    { ...turn, content: "You carry 20 arrows." },
    {
      entries: [
        {
          kind: "item",
          name: "Arrows",
          id: "arrows",
          evidence: "20 arrows",
          carriedBy: "hero",
          carriedQuantity: 20,
        },
      ],
      seconds: 0,
      moves: [],
    },
  );
  const shot = {
    ...handoff,
    rolls: [{ reason: "Longbow attack" }],
    content: "You fire an arrow. You hold the doorway with **19 arrows** left.",
  };
  const changes = { entries: [], moves: [], seconds: 0, combatRound: 1 };
  const remaining = (
    content: string,
    moves:
      | typeof transfer.moves
      | { item: string; from: string; quantity: number; evidence: string }[] = [],
  ) =>
    applyTurn(w, { ...shot, content }, { ...changes, moves }).entries.find((e) => e.id === "arrows")
      ?.holdings;
  assert.deepEqual(remaining(shot.content), { hero: 19 });
  assert.deepEqual(
    remaining(shot.content, [
      { item: "arrows", from: "hero", quantity: 1, evidence: "fire an arrow" },
    ]),
    { hero: 19 },
  );
  assert.deepEqual(remaining("You see an archer with 19 arrows left."), { hero: 20 });
  assert.deepEqual(remaining("You would have 19 arrows left."), { hero: 20 });
});
