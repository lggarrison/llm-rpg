import { test } from "node:test";
import assert from "node:assert/strict";
import { lookupSRD, matchSource } from "../lib/srd";
import { family, terms, templateFor } from "../lib/world";
import { costCSV, estimatePlay } from "../lib/costs";
import { measure } from "../lib/usage";

test("recheck against the pinned source, keeping the previous reference during an outage", async () => {
  const old = { topic: "Beacon", page: 2, excerpt: "old", stale: true };
  const lookup = async () => old;
  const outage = async () => {
    throw Error("unavailable");
  };
  assert.deepEqual(
    await lookupSRD(
      "Beacon",
      lookup,
      async () => assert.fail("outages must not change the reference"),
      outage,
    ),
    old,
  );
  assert.deepEqual(
    await lookupSRD(
      "Beacon",
      async () => null,
      async () => assert.fail("outages must not change the reference"),
      outage,
    ),
    { topic: "Beacon" },
  );
  const saved: unknown[] = [];
  const found = await lookupSRD(
    "Beacon",
    lookup,
    async (key, value) => saved.push([key, value]),
    async () => ["Index", "Beacon. Light lasts one turn."],
  );
  assert.equal(found.page, 2);
  assert.deepEqual(saved, [
    ["beacon", { topic: "Beacon", page: 2, excerpt: "Beacon. Light lasts one turn." }],
  ]);
  assert.equal(matchSource(["Beaconsfield"], "Beacon"), null);
});
test("different rules isolate templates and a repeated design keeps its identity", () => {
  assert.notEqual(family("d20", "5.2.1", ""), family("d20", "5.2.1", "Every zombie attacks twice"));
  assert.notEqual(family("dm", "5.2.1", "Use a d6"), family("dm", "5.2.1", "Use a d12"));
  assert.ok(terms("Four zombies.").includes("zombie"));
  const monster = {
    id: "bell",
    kind: "monster" as const,
    source: "t1",
    name: "Keeper",
    detail: "",
    stats: "",
  };
  const design = { name: "Bell Zombie", base: "Zombie", traits: "Hunts by sound" };
  const first = templateFor(monster, design, "story");
  assert.ok(first);
  assert.equal(
    templateFor(
      { ...monster, id: "other", stats: "Hurt" },
      { ...design, traits: "hunts by sound." },
      "story",
    )?.key,
    first.key,
  );
  assert.notEqual(
    templateFor(monster, { ...design, traits: "Immune to sound" }, "story")?.key,
    first.key,
  );
});
test("journal calls add their actual cost to each model estimate", () => {
  const calls = [
    {
      ...measure("dm", "gpt-6.2-sol"),
      turn_id: "a",
      input_tokens: 10000,
      output_tokens: 1,
      cached_tokens: 0,
      cache_write_tokens: 0,
      estimated_usd: 0.02,
    },
  ];
  const actions = [
    { role: "user", turn_id: "a", status: "complete", started_at: "2026-01-01T00:00:00Z" },
  ];
  const before = estimatePlay(actions, calls)!;
  const after = estimatePlay(actions, [
    ...calls,
    { ...calls[0], task: "journal", estimated_usd: 0.001 },
  ])!;
  assert.equal(after.perTurn["gpt-6.2-sol"], before.perTurn["gpt-6.2-sol"] + 0.001);
  assert.equal(after.perTurn["gpt-6-luna"], before.perTurn["gpt-6-luna"] + 0.001);
});

test("database decimal strings add numerically across checks and export as prices", () => {
  const row = {
    ...measure("dm", "gpt-6.2-sol"),
    turn_id: "a",
    id: 1,
    created_at: "2026-01-01",
    input_tokens: 100,
    output_tokens: 1,
    cached_tokens: 0,
    cache_write_tokens: 0,
    estimated_usd: "0.003" as unknown as number,
  };
  const action = { role: "user", turn_id: "a", status: "complete", started_at: "2026-01-01" };
  const extra = { ...row, task: "journal" as const };
  const before = estimatePlay([action], [row])!;
  assert.equal(
    estimatePlay([action], [row, extra, extra])!.perTurn["gpt-6.2-sol"],
    before.perTurn["gpt-6.2-sol"] + 0.006,
  );
  assert.match(costCSV([row, extra]), /0\.003000000,0\.006000000\r\n$/);
});

test("an empty check on an explicit opening sheet gets one focused, metered retry", async () => {
  const { checkExchange } = await import("../lib/journal-check");
  const { default: OpenAI } = await import("openai");
  const empty = { entries: [], moves: [], seconds: 0 };
  const hero = { id: "hero", kind: "hero", name: "Vale", stats: "12/12 HP", evidence: "I am Vale" };
  let calls = 0,
    charges = 0;
  const job = {
    world: { clock: 0, entries: [], visits: [] },
    reply: {
      turn_id: "first",
      position: 1,
      ruleset: "d20" as const,
      content: "At 8:45, you are at the inn.",
    },
    action: "I am Vale. I have 12/12 HP and a shield.",
    revision: 0,
    token: "claim",
    sources: [],
  };
  const client = new OpenAI({
    apiKey: "test",
    maxRetries: 0,
    fetch: async (_url, init) => {
      calls++;
      const request = JSON.parse(String(init?.body));
      const report = calls === 2 ? { ...empty, entries: [hero] } : empty;
      if (calls === 2) assert.match(request.instructions, /opening sheet/i);
      return Response.json({
        object: "response",
        status: "completed",
        output: [
          { type: "message", content: [{ type: "output_text", text: JSON.stringify(report) }] },
        ],
      });
    },
  });
  const reserve = async () => () => {
    charges++;
  };
  const result = await checkExchange(job, false, reserve, client);
  assert.equal(result.entries[0]?.name, "Vale");
  assert.equal(charges, 2);
  const unchanged = await checkExchange(
    { ...job, action: "How does initiative work?" },
    false,
    reserve,
    client,
  );
  assert.deepEqual(unchanged, empty);
  assert.equal(calls, 3);
  await checkExchange(job, false, reserve, client);
  assert.equal(calls, 5);
  assert.equal(charges, 5);
});
