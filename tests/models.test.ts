import assert from "node:assert/strict";
import { test } from "node:test";
import OpenAI from "openai";
import { isModel, models } from "../lib/models";
import { measure, type Usage } from "../lib/usage";
import { nameCampaign, narrate } from "../lib/dungeon-master";
import { readTurn } from "../lib/client";
import { campaignName, limitTitle, titleFrom } from "../lib/types";
import {
  costCSV,
  displayCost,
  displayRate,
  estimatePlay,
  exampleTurn,
  playerPace,
  completedActions,
} from "../lib/costs";

test("campaign names accept trimmed, single-line titles up to 96 characters", () => {
  assert.equal(campaignName("  The Keeper’s Door  "), "The Keeper’s Door");
  assert.equal(campaignName("a".repeat(96))?.length, 96);
  for (const bad of [null, {}, 42, "", "   ", "a\nb", "a".repeat(97)])
    assert.equal(campaignName(bad), null);
});

test("campaign titles preserve whole Unicode code points at both cutoffs", () => {
  const pitch = "山".repeat(49) + "🐉" + "城".repeat(50);
  assert.equal(titleFrom(pitch), "山".repeat(49) + "🐉…");
  assert.equal(campaignName(titleFrom(pitch)), titleFrom(pitch));
  assert.equal(limitTitle("🐉".repeat(97)), "🐉".repeat(96));
  assert.equal(campaignName("🐉".repeat(96)), "🐉".repeat(96));
  assert.equal(campaignName("🐉".repeat(97)), null);
  assert.equal(campaignName("a\ud83d"), null);
});

const usage = {
  input_tokens: 1352,
  input_tokens_details: { cached_tokens: 1289, cache_write_tokens: 60 },
  output_tokens: 37,
  output_tokens_details: { reasoning_tokens: 10 },
  total_tokens: 1389,
};

test("small charges and missing estimates stay distinct in the cost log", () => {
  assert.equal(displayCost(null), "Unknown");
  assert.equal(displayCost(0), "$0.00");
  assert.equal(displayCost(0.000025), "<$0.0001");
  assert.equal(displayCost(0.031239), "$0.0312");
  const common = { turn_id: crypto.randomUUID(), created_at: new Date().toISOString() };
  const csv = costCSV([
    { ...common, id: 1, ...measure("dm", "gpt-6.3-astra", usage) },
    { ...common, id: 2, ...measure("dm", "gpt-6.3-astra") },
    { ...common, id: 3, ...measure("title", "gpt-6-luna", usage) },
  ]);
  const rows = csv
    .trim()
    .split("\r\n")
    .map((line) => line.split(","));
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[1].slice(5), ["1352", "1289", "60", "37", "0.002619600", "0.002619600"]);
  assert.deepEqual(rows[2].slice(-2), ["", "0.002619600"]);
  assert.deepEqual(rows[3].slice(-2), ["0.000039190", "0.002658790"]);
});

test("new campaigns compare cost per turn without assuming a pace", () => {
  assert.deepEqual(
    Object.values(exampleTurn).map((cost) => displayRate(cost, null)),
    ["$0.0006/turn", "$0.0049/turn", "$0.0063/turn", "$0.0125/turn", "$0.05/turn"],
  );
  assert.equal(displayRate(0.0001, 20), "<$0.01/hr");
});

function action(turn_id: string, minute: number) {
  return {
    turn_id,
    started_at: new Date(minute * 60_000).toISOString(),
    role: "user",
    status: "complete",
  };
}

test("pace measures intervals between real actions and ignores invalid times and breaks", () => {
  const pace = (...minutes: number[]) => playerPace(minutes.map((m, i) => action(String(i), m)));
  assert.equal(pace(), null);
  assert.equal(pace(0, 1), null);
  assert.equal(pace(0, 1, 1), null);
  assert.equal(pace(0, 1, 11, 1440), null);
  assert.equal(pace(0, 1, 6), 20);
  assert.equal(pace(0, 1, 11, 16, 1440), 20);
  assert.equal(pace(0, 1, 2), 60);
  assert.equal(pace(0, 5, 10), 12);
  assert.equal(
    playerPace([action("a", 0), { ...action("b", 1), started_at: "invalid" }, action("c", 2)]),
    null,
  );
});

test("only the ten most recent completed player actions affect pace, even on retry", () => {
  const messages = Array.from({ length: 12 }, (_, i) => {
    const player = action(String(i), i === 0 ? 0 : i + 4);
    return [
      player,
      {
        ...player,
        role: "assistant",
        started_at: new Date(0).toISOString(),
        status: i === 11 ? "pending" : "complete",
      },
    ];
  })
    .flat()
    .reverse();
  const actions = completedActions(messages);
  assert.equal(actions.length, 10);
  assert.equal(actions[0].turn_id, "1");
  assert.equal(actions.at(-1)?.turn_id, "10");
  assert.equal(playerPace(actions), 60);
});

test("hourly rates count player turns, including dice calls, and skip incomplete turns", () => {
  const recorded = {
    estimated_usd: 0.001,
    input_tokens: 1352,
    cached_tokens: 1289,
    cache_write_tokens: 60,
    output_tokens: 37,
  };
  const rows = ["first", "first", "second", "missing"].map((turn_id) => ({ ...recorded, turn_id }));
  const incomplete = { ...recorded, turn_id: "missing", output_tokens: null };
  assert.equal(
    estimatePlay(
      [action("missing", 0)],
      [...rows, { ...recorded, turn_id: "missing", estimated_usd: null }],
    ),
    null,
  );
  const actions = [
    action("first", 0),
    action("second", 3),
    action("missing", 6),
    action("third", 9),
  ];
  const early = estimatePlay(actions.slice(0, 2), rows);
  assert.equal(early?.turnsPerHour, null);
  assert.equal(estimatePlay(actions, [incomplete]), null);
  const sample = estimatePlay(actions, [...rows, incomplete, { ...recorded, turn_id: "third" }]);
  assert.ok(sample);
  assert.equal(sample.turnsPerHour, 20);
  // Four priced requests across three fully priced turns, at 20 player actions per hour.
  assert.equal((sample.perTurn["gpt-6.3-astra"] * sample.turnsPerHour).toFixed(6), "0.069856");
  assert.equal(displayRate(sample.perTurn["gpt-6.3-astra"], sample.turnsPerHour), "$0.07/hr");
  assert.equal(displayRate(sample.perTurn["gpt-6.3-astra"], 60), "$0.21/hr");
});

test("only the five advertised model IDs are accepted", () => {
  assert.equal(Object.keys(models).length, 5);
  for (const id of Object.keys(models)) assert.equal(isModel(id), true);
  for (const id of ["toString", "__proto__", "gpt-6", "", {}, null, ["gpt-6-luna"]])
    assert.equal(isModel(id), false);
});

test("cache reads, writes and reasoning each count once, including long requests", () => {
  assert.equal(measure("dm", "gpt-6.3-astra", usage).estimated_usd, 0.0026196);
  assert.equal(
    measure("dm", "gpt-6.3-astra", { ...usage, input_tokens: 300000 }).estimated_usd,
    4.7828672,
  );
  assert.equal(
    measure("dm", "gpt-5.4-mini", {
      ...usage,
      input_tokens_details: { cached_tokens: 1152, cache_write_tokens: 0 },
    }).estimated_usd,
    0.0004029,
  );
  assert.equal(measure("title", "gpt-6-luna").estimated_usd, null);
});

test("rules stay with the selected DM, including full history, and a lost stream has unknown usage", async () => {
  const campaign = crypto.randomUUID();
  const messages = [
    { role: "user" as const, content: "I promise to return." },
    { role: "assistant" as const, content: "Mara nods." },
    { role: "user" as const, content: "How does advantage work?" },
  ];
  const seen: Usage[] = [];
  const client = new OpenAI({
    apiKey: "test",
    maxRetries: 0,
    fetch: async (_url, init) => {
      const payload = JSON.parse(String(init?.body));
      assert.equal(payload.model, "gpt-6.2-sol");
      assert.equal(payload.prompt_cache_key, campaign);
      assert.equal(payload.input[0].role, "developer");
      assert.deepEqual(payload.input.slice(1), messages);
      return new Response("", { headers: { "Content-Type": "text/event-stream" } });
    },
  });
  await assert.rejects(
    narrate(
      {
        campaign,
        model: "gpt-6.2-sol",
        reserve: async () => (u) => {
          seen.push(u);
        },
        saved: [],
        saveRolls: async () => {},
        emit: () => {},
        messages: messages.map((m) => ({
          ...m,
          turn_id: crypto.randomUUID(),
          status: "complete",
          rolls: [],
        })),
        signal: new AbortController().signal,
      },
      client,
    ),
    /Interrupted/,
  );
  assert.equal(seen.length, 1);
  assert.equal(seen[0].estimated_usd, null);
  assert.equal(seen[0].task, "dm");
});

test("one Luna title from the opening exchange, with fallback on failure or invalid output", async () => {
  const seen: Usage[] = [];
  const requests: string[] = [];
  const client = new OpenAI({
    apiKey: "test",
    maxRetries: 0,
    fetch: async (_url, init) => {
      requests.push(String(init?.body));
      if (requests.length === 3) return new Response(null, { status: 503 });
      const text = requests.length === 1 ? "“The Silent Bell”" : "Bad\nMore";
      return Response.json({
        object: "response",
        status: "completed",
        usage,
        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text }] }],
      });
    },
  });
  const title = () =>
    nameCampaign(
      "I return.",
      "A bell tolls.",
      async () => (u) => {
        seen.push(u);
      },
      client,
    );
  assert.equal(await title(), "The Silent Bell");
  assert.equal(await title(), undefined);
  assert.equal(await title(), undefined);
  assert.equal(requests.length, 3);
  const payload = JSON.parse(requests[0]);
  assert.equal(payload.model, "gpt-6-luna");
  assert.deepEqual(payload.input, [
    { role: "user", content: "I return." },
    { role: "assistant", content: "A bell tolls." },
  ]);
  assert.equal(seen.length, 3);
  assert.equal(seen[0].task, "title");
  assert.equal(seen[0].input_tokens, usage.input_tokens);
  assert.equal(seen[2].estimated_usd, null);
});

test(
  "a title can arrive after the composer is ready for a new turn",
  { timeout: 2000 },
  async () => {
    const stream = new TransformStream();
    const writer = stream.writable.getWriter();
    const got = Promise.withResolvers<string>();
    const encoder = new TextEncoder();
    const refreshed = Promise.withResolvers<void>();
    const saved = readTurn(new Response(stream.readable), () => {}, got.resolve, refreshed.resolve);
    await writer.write(encoder.encode('{"type":"done"}\n'));
    assert.equal(await saved, "saved");
    await writer.write(encoder.encode('{"type":"title","title":"Saltwatch"}\n'));
    await writer.close();
    assert.equal(await got.promise, "Saltwatch");
    await refreshed.promise;
  },
);
