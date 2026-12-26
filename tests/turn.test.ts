import assert from "node:assert/strict";
import { test } from "node:test";
import OpenAI from "openai";
import { narrate, ReplyLimit, rollDice } from "../lib/dungeon-master";
import { readTurn } from "../lib/client";
import { usageLog } from "../lib/usage-log";
import { createClient } from "@supabase/supabase-js";
import type { Message } from "../lib/types";
import { editRule } from "../lib/play-rules";
import { validRules } from "../lib/rules";

const action: Message = {
  turn_id: crypto.randomUUID(),
  role: "user",
  content: "I climb.",
  status: "complete",
  rolls: [],
};
const options = {
  model: "gpt-5.4-mini" as const,
  campaign: crypto.randomUUID(),
  reserve: async () => () => {},
  messages: [action],
  signal: new AbortController().signal,
  saved: [],
  saveRolls: async () => {},
  emit: () => {},
};
const args = { reason: "Climb", sides: 20, count: 1, adjudication: "DC 12, +2 to climb" };
const complete = (output: object[]) => ({ type: "response.completed", response: { output } });
const text = { type: "response.output_text.delta", delta: "You climb." };
const call = {
  type: "function_call",
  name: "roll_dice",
  arguments: JSON.stringify(args),
  call_id: "call_climb",
};
function dm(...responses: object[][]) {
  return inspecting(() => {}, ...responses);
}
type Payload = {
  input: { role: string; content: string; output?: string }[];
  max_output_tokens: number;
  tools: { name: string }[];
  tool_choice: string;
};
function inspecting(inspect: (payload: Payload) => void, ...responses: object[][]) {
  return new OpenAI({
    apiKey: "testing",
    maxRetries: 0,
    fetch: async (_url, init) => {
      inspect(JSON.parse(String(init?.body)));
      const batch = responses.shift();
      assert.ok(batch);
      return new Response(batch.map((e) => "data: " + JSON.stringify(e) + "\n\n").join(""), {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
}
test("a saved journal stays out of narration and a lookup precedes any dice", async () => {
  const before: string[] = [];
  const lookup = {
    type: "function_call",
    call_id: "rule",
    name: "lookup_rule",
    arguments: JSON.stringify({ topic: "Climbing" }),
  };
  const result = await narrate(
    {
      ...options,
      memory: {
        data: "Keeper carries a brass key",
        lookup: async (topic) => {
          before.push("reference");
          return { topic, excerpt: "Climbing test", page: 3 };
        },
      },
      saveRolls: async () => {
        before.push("roll");
      },
    },
    inspecting(
      (payload) => {
        assert.match(JSON.stringify(payload.input), /brass key/);
        assert.equal(payload.max_output_tokens, 2400);
      },
      [complete([lookup, call])],
      [complete([{ ...call, call_id: "after" }])],
      [text, complete([])],
    ),
  );
  assert.deepEqual(before, ["reference", "roll"]);
  assert.equal(result, text.delta);
});
test("No rules refuses a dice call before saving or emitting a result", async () => {
  await assert.rejects(
    narrate(
      {
        ...options,
        rules: { mode: "story", text: "" },
        saveRolls: async () => assert.fail(),
        emit: () => assert.fail(),
      },
      dm([complete([call])]),
    ),
    /Dice unavailable/,
  );
});

test("realistic dice groups and limits", () => {
  assert.deepEqual(rollDice(JSON.stringify({ ...args, count: 2 }), (s) => s).values, [20, 20]);
  for (const value of [{ count: 0 }, { sides: 99 }, { count: 1.5 }, { count: 41 }, { reason: "" }])
    assert.throws(() => rollDice(JSON.stringify({ ...args, ...value })));
});
test("dice are committed before display and a narration is streamed", async () => {
  const events: string[] = [];
  const result = await narrate(
    {
      ...options,
      saveRolls: async (rolls) => {
        assert.equal(rolls.length, 1);
        assert.ok(rolls[0].values[0] >= 1 && rolls[0].values[0] <= 20);
        events.push("saved");
      },
      emit: (event) => events.push(event.type),
    },
    dm([complete([call])], [text, complete([])]),
  );
  assert.deepEqual(events, ["saved", "roll", "text"]);
  assert.equal(result, text.delta);
});
test("a database write failure never displays an unsaved roll", async () => {
  await assert.rejects(
    narrate(
      {
        ...options,
        saveRolls: async () => {
          throw new Error("write failed");
        },
        emit: () => assert.fail(),
      },
      dm([complete([call])]),
    ),
    /write failed/,
  );
});
test("partial streams never finish the turn", async () => {
  await assert.rejects(narrate(options, dm([text])), /Interrupted/);
  await assert.rejects(
    readTurn(new Response(JSON.stringify({ type: "text", text: "You" }) + "\n"), () => {}),
    /interrupted/,
  );
});

const limited = {
  type: "response.incomplete",
  response: {
    incomplete_details: { reason: "max_output_tokens" },
    usage: { input_tokens: 120, output_tokens: 2400 },
    output: [
      { type: "reasoning" },
      {
        type: "message",
        phase: "final_answer",
        content: [{ type: "output_text", text: text.delta }],
      },
    ],
  },
};

test("each ruleset gets pacing guidance and the same output budget, including after dice", async () => {
  const inspect = ({ input, max_output_tokens }: Payload) => {
    assert.equal(max_output_tokens, 2400);
    const guide = input[0].content;
    assert.match(guide, /20–50 words for quick questions/);
    assert.match(guide, /70–150 for normal play/);
    assert.match(guide, /50–100 for combat or loot/);
    assert.match(guide, /150–250/);
    assert.match(guide, /cause and effect/i);
    assert.match(guide, /gesture or line of dialogue/i);
    assert.match(guide, /go beyond the target/i);
    assert.match(guide, /every reward, quantity, effect, clue and consequence/);
    assert.doesNotMatch(guide, /offer to continue|one section at a time/);
  };
  for (const mode of ["story", "player", "suggest", "dm"] as const) {
    await narrate(
      { ...options, rules: { mode, text: "" } },
      inspecting(inspect, [text, complete([])]),
    );
  }
  await narrate(options, inspecting(inspect, [complete([call])], [text, complete([])]));
});

test("a shorter retry keeps the action and rolls, and its instruction lasts one attempt", async () => {
  const roll = rollDice(JSON.stringify(args), () => 13);
  const turn = { ...options, saved: [roll] };
  const requests: Payload[] = [];
  const client = inspecting(
    (p) => requests.push(p),
    [text, complete([])],
    [text, complete([])],
    [text, complete([])],
  );
  await narrate({ ...turn, shorter: true }, client);
  await narrate(turn, client);
  await narrate({ ...turn, shorter: true, rules: null }, client);
  for (const { input, tool_choice, max_output_tokens } of requests) {
    assert.equal(max_output_tokens, 2400);
    assert.equal(tool_choice, "none");
    assert.deepEqual(
      input.filter((m) => m.role === "user"),
      [{ role: "user", content: action.content }],
    );
    assert.deepEqual(JSON.parse(input.at(-1)!.output!), roll);
  }
  assert.match(requests[0].input[2].content, /this retry only/i);
  assert.match(requests[0].input[2].content, /why the outcome matters/i);
  assert.equal(requests[0].input[2].role, "developer");
  assert.deepEqual(
    requests[1].input,
    requests[0].input.filter((_, i) => i !== 2),
  );
  assert.match(requests[2].input[0].content, /familiar 5e/);
  assert.match(requests[2].input[2].content, /this retry only/i);
});

test("a length-limited answer pauses with its text and usage until the player continues", async () => {
  const outputs: (number | null)[] = [];
  const turn = {
    ...options,
    messages: [{ ...action, content: "Teach me every signal in the lighthouse manual." }],
  };
  await assert.rejects(
    narrate(
      {
        ...turn,
        reserve: async () => (usage) => {
          outputs.push(usage.output_tokens);
        },
        onRules: () => assert.fail("A paused turn cannot publish changes"),
      },
      dm([text, limited]),
    ),
    { name: "ReplyLimit", content: text.delta, draft: null },
  );
  assert.deepEqual(outputs, [2400]);

  const rest = " At the top, the lamp flashes twice.";
  const streamed: string[] = [];
  const result = await narrate(
    {
      ...turn,
      partial: text.delta,
      continueFrom: text.delta.length,
      emit: (event) => {
        if (event.type === "text") streamed.push(event.text);
      },
    },
    inspecting(
      ({ input, tool_choice }) => {
        assert.equal(tool_choice, "none");
        assert.deepEqual(input.slice(1, -1), [
          { role: "user", content: turn.messages[0].content },
          { role: "assistant", content: text.delta },
        ]);
        assert.equal(input.at(-1)?.role, "developer");
        assert.match(input.at(-1)!.content, /continue/i);
      },
      [{ ...text, delta: rest }, complete([])],
    ),
  );
  assert.equal(result, text.delta + rest);
  assert.equal(streamed.join(""), result);
});

for (const [button, intent] of [
  ["Retry turn", {}],
  ["Retry with a shorter reply", { shorter: true }],
  ["Continue reply from an older pause", { continueFrom: text.delta.length }],
] as const) {
  test(`${button} cannot start a paid call after another tab saves more text`, async () => {
    const turn = {
      ...options,
      ...intent,
      partial: text.delta + " The door opens.",
      reserve: async () => assert.fail("Stale requests must not reserve a model call"),
    };
    await assert.rejects(narrate(turn, dm([text, complete([])])), { name: "ReplyChanged" });
  });
}

test("only final narration confirmed by the length limit event can be resumed", async () => {
  const refusal = { type: "message", content: [{ type: "refusal", refusal: "Declined" }] };
  const answer = limited.response.output[1];
  for (const output of [
    [answer, call],
    [refusal],
    [{ ...answer, phase: "commentary" }],
    [{ ...answer, content: [] }],
    [{ ...answer, content: [{ type: "output_text", text: "Different text" }] }],
  ]) {
    await assert.rejects(
      narrate(options, dm([text, { ...limited, response: { ...limited.response, output } }])),
      { name: "ReplyLimit", content: null, draft: null },
    );
  }
  const filtered = { ...limited.response, incomplete_details: { reason: "content_filter" } };
  await assert.rejects(
    narrate(options, dm([text, { ...limited, response: filtered }])),
    /Interrupted/,
  );
  await assert.rejects(narrate(options, dm([limited])), { name: "ReplyLimit", content: null });
});

test("a cutoff cannot skip a required roll or publish an unfinished edit", async () => {
  const rules = { mode: "dm" as const, text: "" };
  const turn = { ...options, rules, onRules: () => assert.fail("Still pending") };
  const change = edit("dm", "", stealth, "", true);
  await assert.rejects(narrate(turn, dm([complete([change])], [text, limited])), {
    name: "ReplyLimit",
    content: null,
    draft: null,
  });
  await assert.rejects(
    narrate(turn, dm([complete([change])], [complete([call])], [text, limited])),
    { name: "ReplyLimit", content: text.delta, draft: stealth },
  );
});

test("continuing a paused reply cannot roll or edit rules again", async () => {
  const turn = {
    ...options,
    partial: text.delta,
    continueFrom: text.delta.length,
    saveRolls: async () => assert.fail(),
  };
  for (const tool of [call, edit("player", action.content)]) {
    await assert.rejects(narrate(turn, dm([complete([tool])])), /Tools unavailable/);
  }
  await assert.rejects(narrate(turn, dm([complete([])])), /Unfinished/);
});

test("a second length limit keeps the earlier text too", async () => {
  const partial = "You find a ladder. ";
  const turn = { ...options, partial, continueFrom: partial.length };
  await assert.rejects(narrate(turn, dm([text, limited])), (error) => {
    assert.ok(error instanceof ReplyLimit);
    assert.equal(error.content, turn.partial + text.delta);
    return true;
  });
});

test("a lost stream requests a cost refresh on EOF and on read errors", async () => {
  for (const stream of [
    new Response(""),
    new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new Error("offline"));
        },
      }),
    ),
  ]) {
    let refreshed = 0;
    await assert.rejects(
      readTurn(
        stream,
        () => assert.fail(),
        undefined,
        () => refreshed++,
      ),
    );
    assert.equal(refreshed, 1);
  }
});

test("each paid call gets a durable entry and only the cost update is retried", async () => {
  const calls: string[] = [];
  let id = 0;
  const db = createClient("https://example.test", "test", {
    global: {
      fetch: async (url, init) => {
        if (init?.method === "POST") {
          calls.push("reserve " + ++id);
          return Response.json({ id });
        }
        calls.push("finish " + new URL(String(url)).searchParams.get("id"));
        if (calls.length === 2) return Response.json({ message: "try again" }, { status: 503 });
        return Response.json({ id });
      },
    },
  });
  const reserve = usageLog(db, options.campaign, action.turn_id);
  const priced = (output: object[]) => ({
    type: "response.completed",
    response: { output, usage: { input_tokens: 30, output_tokens: 20 } },
  });
  const result = await narrate({ ...options, reserve }, dm([priced([call])], [text, priced([])]));
  assert.equal(result, text.delta);
  assert.deepEqual(calls, ["reserve 1", "finish eq.1", "finish eq.1", "reserve 2", "finish eq.2"]);
  await assert.rejects(
    narrate(
      {
        ...options,
        reserve: async () => {
          throw new Error("no log");
        },
      },
      dm(),
    ),
    /no log/,
  );
});
test("pre-roll prose cannot stand in for an empty or refused final answer", async () => {
  await assert.rejects(
    narrate(options, dm([text, complete([call])], [complete([])])),
    /Unfinished/,
  );
  const refusal = { type: "message", content: [{ type: "refusal", refusal: "Declined" }] };
  await assert.rejects(
    narrate(options, dm([text, complete([call])], [text, complete([refusal])])),
    /declined/,
  );
  assert.equal(
    await narrate(options, dm([text, complete([call])], [text, complete([])])),
    text.delta + "\n\n" + text.delta,
  );
});

test("retrying an already saved turn refreshes costs without re-streaming it", async () => {
  let refreshes = 0;
  const status = await readTurn(
    Response.json({ saved: true }),
    () => assert.fail(),
    undefined,
    () => refreshes++,
  );
  assert.equal(status, "reload");
  assert.equal(refreshes, 1);
});
test("a saved pause reloads the pending reply instead of announcing completion", async () => {
  const stream = new Response('{"type":"paused"}\n');
  assert.equal(await readTurn(stream, () => assert.fail()), "reload");
});
test("a resumed reply has the original dice and cannot request replacements", async () => {
  const roll = rollDice(JSON.stringify(args), () => 12);
  const client = new OpenAI({
    apiKey: "testing",
    maxRetries: 0,
    fetch: async (_url, init) => {
      const payload = JSON.parse(String(init?.body));
      assert.equal(payload.tool_choice, "none");
      assert.deepEqual(JSON.parse(payload.input.at(-1).output), roll);
      return new Response(
        [text, complete([])].map((e) => "data: " + JSON.stringify(e) + "\n\n").join(""),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  assert.equal(
    await narrate({ ...options, saved: [roll], saveRolls: async () => assert.fail() }, client),
    text.delta,
  );
});
test("wire format handles split Unicode and separate events", async () => {
  const bytes = new TextEncoder().encode('{"type":"text","text":"⚔"}\n{"type":"done"}\n');
  const stream = new ReadableStream({
    start(c) {
      for (const b of bytes) c.enqueue(Uint8Array.of(b));
      c.close();
    },
  });
  const got: string[] = [];
  assert.equal(
    await readTurn(new Response(stream), (e) => {
      if (e.type === "text") got.push(e.text);
    }),
    "saved",
  );
  assert.deepEqual(got, ["⚔"]);
});

test("the same pitch receives only the active system and tools, with a legacy path for interrupted play", async () => {
  const messages = [{ ...action, content: "I explore an abandoned tower." }];
  const inspect = (pattern: RegExp, names: string[]) =>
    inspecting(
      ({ input, tools }) => {
        assert.match(input[0].content, pattern);
        if (!names.includes("roll_dice"))
          assert.doesNotMatch(input[0].content, /5e|fifth edition|SRD|Second Wind/i);
        assert.deepEqual(
          tools.map((t) => t.name),
          names,
        );
        assert.equal(input.at(-1)?.content, messages[0].content);
      },
      [text, complete([])],
    );
  await narrate(
    { ...options, messages },
    inspect(/SRD 5.2.1[\s\S]*two uses of Second Wind/, [
      "propose_ruleset",
      "update_rule",
      "roll_dice",
    ]),
  );
  await narrate(
    { ...options, messages, rules: { mode: "story", text: "" } },
    inspect(/Pure storytelling/, ["propose_ruleset"]),
  );
  await narrate(
    { ...options, messages, rules: { mode: "player", text: "" } },
    inspect(/Only the player/, ["propose_ruleset", "update_rule"]),
  );
  await narrate({ ...options, messages, rules: null }, inspect(/familiar 5e/, ["roll_dice"]));
});

const stealth = "Stealth succeeds on 4+ on a d6.";
const edit = (basis: string, quote = "", after = stealth, before = "", roll_now = false) => ({
  ...call,
  call_id: "call_edit",
  name: "update_rule",
  arguments: JSON.stringify({ basis, quote, before, after, roll_now }),
});

test("a refused or invented rule cannot authorize dice, but accepted suggestions update one rule", async () => {
  const suggestion: Message = {
    ...action,
    role: "assistant",
    ruleset: "suggest",
    content: "Use 4+ on a d6?",
  };
  const accept: Message = { ...action, ruleset: "suggest", content: "Yes, use it." };
  const refuse: Message = { ...accept, content: "No, skip that rule." };
  const rules = { mode: "suggest" as const, text: "A candle lasts one scene." };
  const approved = edit("approved", accept.content);
  for (const mode of ["player", "suggest", "d20"] as const) {
    assert.throws(() => editRule({ ...rules, mode }, [action], edit("dm").arguments));
  }
  assert.throws(() => editRule(rules, [action, suggestion, refuse], approved.arguments));
  const misread = edit("approved", refuse.content, stealth, "", true);
  assert.throws(() => editRule(rules, [action, suggestion, refuse], misread.arguments));
  assert.throws(() =>
    editRule(
      rules,
      [action, suggestion, { ...accept, content: "Yes, but don't use that rule." }],
      edit("approved", "Yes").arguments,
    ),
  );
  assert.throws(() =>
    editRule(
      rules,
      [action, { ...suggestion, proposed_ruleset: "story" }, accept],
      approved.arguments,
    ),
  );
  assert.throws(() => editRule(rules, [action], approved.arguments));
  const updates: (string | null)[] = [];
  const turn = {
    ...options,
    rules,
    onRules: (draft: string | null) => updates.push(draft),
    saveRolls: async () => assert.fail(),
  };
  await narrate(turn, dm([{ ...text, delta: suggestion.content }, complete([])]));
  await narrate(
    { ...turn, messages: [action, suggestion, refuse] },
    dm([complete([call, misread])], [text, complete([])]),
  );
  await narrate(
    { ...turn, messages: [action, suggestion, accept] },
    dm([complete([approved])], [text, complete([])]),
  );
  assert.deepEqual(updates, [null, null, rules.text + "\n" + stealth]);
  const saved = { ...rules, text: updates.at(-1)! };
  const change = edit("player", "Change stealth", "5+", "4+");
  assert.equal(
    editRule(saved, [{ ...action, content: "Change stealth to 5+" }], change.arguments),
    saved.text.replace("4+", "5+"),
  );
  assert.throws(() =>
    editRule(
      { ...saved, text: "4+ and 4+" },
      [{ ...action, content: "Change stealth" }],
      change.arguments,
    ),
  );
});

test("a staged rule and its exact target survive an interruption, later edits apply to new rolls", async () => {
  const rules = { mode: "dm" as const, text: "" };
  const check = (target: number) => ({
    ...call,
    arguments: JSON.stringify({
      reason: "Stealth",
      sides: 6,
      count: 1,
      adjudication: "Sneak on " + target + "+, no modifier",
    }),
  });
  const saved: Message["rolls"] = [];
  let staged = "";
  const turn = {
    ...options,
    rules,
    draw: () => 4,
    saveRolls: async (rolls: Message["rolls"], draft: string | null) => {
      staged = draft!;
      saved.push(...rolls);
    },
    emit: (event: { type: string }) => {
      if (event.type === "roll") assert.equal(staged, stealth);
    },
  };
  await assert.rejects(
    narrate(
      turn,
      inspecting(
        ({ tools, tool_choice }) => {
          if (tools.length === 1 && tools[0].name === "roll_dice" && !saved.length)
            assert.equal(tool_choice, "required");
        },
        [complete([edit("dm", "Invent one", stealth, "", true)])],
        [complete([check(4)])],
        [text],
      ),
    ),
    /Interrupted/,
  );
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].values, [4]);
  assert.match(saved[0].adjudication!, /4\+/);
  await narrate(
    { ...options, rules: { ...rules, text: staged }, saved, draw: () => assert.fail() },
    inspecting(
      ({ input, tool_choice }) => {
        assert.equal(tool_choice, "none");
        assert.ok(input[0].content.includes(stealth));
        assert.deepEqual(JSON.parse(input.at(-1)!.output!), saved[0]);
      },
      [{ ...text, delta: "Success." }, complete([])],
    ),
  );
  await narrate(
    {
      ...options,
      rules: { ...rules, text: stealth.replace("4+", "5+") },
      draw: () => 4,
      saveRolls: async (rolls) => {
        assert.deepEqual(rolls[0].values, [4]);
        assert.match(rolls[0].adjudication!, /5\+/);
      },
    },
    inspecting(
      ({ input }) => {
        assert.match(input[0].content, /5\+/);
        assert.doesNotMatch(input[0].content, /4\+/);
      },
      [complete([check(5)])],
      [{ ...text, delta: "Failure." }, complete([])],
    ),
  );
});

test("a proposed switch pauses before dice and a continuation keeps the pitch and spent potion", async () => {
  const proposal = {
    ...call,
    name: "propose_ruleset",
    arguments: JSON.stringify({ target: "story", question: "Switch to No rules?" }),
  };
  const pitch: Message = {
    ...action,
    ruleset: "d20",
    content: "I have 6 of 14 HP. I drink my potion. No stats now.",
  };
  const ask = { ...options, messages: [pitch], saveRolls: async () => assert.fail() };
  const content = await narrate(
    {
      ...ask,
      onRules: (draft, mode) => {
        assert.equal(draft, null);
        assert.equal(mode, "story");
      },
    },
    dm([complete([proposal])]),
  );
  assert.equal(content, "Switch to No rules?");
  await assert.rejects(narrate(ask, dm([complete([call, proposal])])), /Invalid switch/);
  const messages: Message[] = [
    pitch,
    { ...pitch, role: "assistant", content },
    { ...action, ruleset: "story", content: "Switch to No rules and continue" },
  ];
  await narrate(
    { ...options, messages, rules: { mode: "story", text: "", decision: "switch" } },
    inspecting(
      ({ input, tools }) => {
        assert.equal(tools.length, 0);
        assert.match(input[0].content, /exactly once/);
        assert.equal(input.filter((m) => m.content === pitch.content).length, 1);
      },
      [text, complete([])],
    ),
  );
  messages.push(
    {
      ...action,
      role: "assistant",
      ruleset: "story",
      content: "Your potion is spent. The wound closes.",
    },
    { ...action, ruleset: "d20" },
  );
  await narrate(
    { ...options, messages },
    inspecting(
      ({ input }) => {
        assert.match(input[0].content, /reconcile progression/);
        assert.match(input.at(-3)!.content, /potion is spent/);
        assert.match(input.at(-2)!.content, /Open d20/);
      },
      [text, complete([])],
    ),
  );
});

test("legacy review precedes narration and preserves prior edits even when nothing qualifies", async () => {
  const quote = "Every floor restores our spell slots.";
  const messages: Message[] = [
    { ...action, ruleset: null, content: quote },
    { ...action, ruleset: null, role: "assistant", content: "Agreed." },
    { ...action, ruleset: "d20" },
  ];
  const rules = { mode: "d20" as const, text: "Keep my edits.", recover: true };
  for (const entries of [
    [],
    [
      { quote, scope: "standing", rule: quote },
      { quote: "Just this once", scope: "one_off", rule: "Free climbing." },
      { quote: "We stopped this", scope: "inactive", rule: "Full health after each action." },
    ],
  ]) {
    const review = {
      ...call,
      name: "review_legacy_rules",
      arguments: JSON.stringify({ rules: entries }),
    };
    const drafts: (string | null)[] = [];
    const choices: string[] = [];
    const reply = await narrate(
      { ...options, rules, messages, onRules: (draft) => drafts.push(draft) },
      inspecting(
        ({ tools, tool_choice }) => {
          choices.push(tool_choice);
          if (choices.length === 1)
            assert.deepEqual(
              tools.map((t) => t.name),
              ["propose_ruleset", "review_legacy_rules"],
            );
          else assert.ok(!tools.some((t) => t.name === "review_legacy_rules"));
        },
        [complete([review])],
        [text, complete([])],
      ),
    );
    assert.deepEqual(choices, ["required", "auto"]);
    assert.equal(reply, text.delta);
    assert.deepEqual(drafts, [entries.length ? rules.text + "\n" + quote : null]);
  }
  await assert.rejects(
    narrate({ ...options, rules, messages }, dm([text, complete([])])),
    /Missing required tool/,
  );
});

test("when a new rule calls for dice, narration alone cannot complete the action", async () => {
  const update = edit("dm", "", stealth, "", true);
  await assert.rejects(
    narrate(
      { ...options, rules: { mode: "dm", text: "" }, emit: () => assert.fail() },
      dm([complete([update])], [text, complete([])]),
    ),
    /Missing required tool/,
  );
});

test("recovery accepts only legacy player evidence, appends once and respects the editor limit", () => {
  const rules = { mode: "d20" as const, recover: true, text: "Keep this edit." };
  const content = "Every floor restores our spell slots.";
  const messages: Message[] = [
    { ...action, ruleset: null, content },
    { ...action, ruleset: "dm", content: stealth },
    { ...action, ruleset: "d20" },
  ];
  const request = edit("recovery", content, content).arguments;
  const recovered = editRule(rules, messages, request);
  assert.equal(recovered, rules.text + "\n" + content);
  assert.equal(editRule({ ...rules, text: recovered }, messages, request), recovered);
  assert.throws(() => editRule({ ...rules, recover: false }, messages, request));
  assert.throws(() => editRule(rules, messages, edit("recovery", stealth).arguments));
  assert.throws(() =>
    editRule(rules, messages, edit("recovery", content, "New", rules.text).arguments),
  );
  assert.ok(validRules("🎲".repeat(4000)));
  assert.ok(!validRules("x".repeat(4001)));
  assert.throws(() => editRule({ ...rules, text: "x".repeat(4000) }, messages, request));
});

test("a fresh attack recovers from a false dice outage without publishing the stall or repeating old dice", async () => {
  const output: string[] = [];
  const old = {
    ...action,
    role: "assistant" as const,
    content: "The keeper distracts the raider.",
    ruleset: "d20" as const,
    rolls: [{ reason: "Raider attack", sides: 20, count: 1, values: [7] }],
  };
  const requests: Payload[] = [];
  const result = await narrate(
    {
      ...options,
      messages: [old, { ...action, content: "Attack the wounded raider.", ruleset: "d20" }],
      memory: { data: "{}", lookup: async () => assert.fail() },
      emit: (e) => {
        if (e.type === "text") output.push(e.text);
      },
      draw: () => 12,
    },
    inspecting(
      (p) => requests.push(p),
      [
        { ...text, delta: "The dice roller is still unavailable. Your attack is queued." },
        complete([]),
      ],
      [complete([call])],
      [{ ...text, delta: "Your attack lands." }, complete([])],
    ),
  );
  assert.equal(result, "Your attack lands.");
  assert.deepEqual(output, [result]);
  assert.match(JSON.stringify(requests[0].input), /Raider attack/);
  assert.deepEqual(
    requests[1].tools.map((t) => t.name),
    ["roll_dice"],
  );
  assert.equal(requests[1].tool_choice, "required");
  assert.equal(requests[2].input.filter((v) => v.output).length, 1);
});

test("a missing attack modifier is a genuine question and must not force a roll", async () => {
  const question = "I can't roll until I know your attack modifier. What is it?";
  const got = await narrate(
    {
      ...options,
      messages: [{ ...action, content: "I attack the archer." }],
      saveRolls: async () => assert.fail(),
    },
    dm([{ ...text, delta: question }, complete([])]),
  );
  assert.equal(got, question);
});

test("mentioning dice and a missing modifier together does not force a second request", async () => {
  const question = "Before I roll the dice, I'm missing your attack modifier. What is it?";
  const got = await narrate(
    {
      ...options,
      messages: [{ ...action, content: "I attack the archer." }],
      saveRolls: async () => assert.fail(),
    },
    dm([{ ...text, delta: question }, complete([])]),
  );
  assert.equal(got, question);
});

test("an unconscious hero is not asked to play through the keeper and enemies' turns", async () => {
  const outage = "You are unconscious. The keeper still has her potion, and her turn is next.";
  const follow = "The keeper heals you. Raider 2 acts next.";
  const decision = "The raider misses. You are awake and can stand or retreat.";
  const saved: number[][] = [];
  const result = await narrate(
    {
      ...options,
      messages: [{ ...action, content: "Drink my potion and stand up." }],
      memory: { data: "{}", actors: ["Keeper", "Raider 2"], lookup: async () => assert.fail() },
      draw: () => 8,
      saveRolls: async (rolls) => {
        saved.push(rolls.map((r) => r.values[0]));
      },
    },
    dm(
      [complete([call])],
      [{ ...text, delta: outage }, complete([])],
      [complete([{ ...call, call_id: "healing" }])],
      [{ ...text, delta: follow }, complete([])],
      [complete([{ ...call, call_id: "enemy" }])],
      [{ ...text, delta: decision }, complete([])],
    ),
  );
  assert.equal(result, [outage, follow, decision].join("\n\n"));
  assert.deepEqual(saved, [[8], [8, 8], [8, 8, 8]]);
});
test("combat waits for an actual player choice and honors an explicit pause", async () => {
  const messages = [{ ...action, content: "Attack the raider." }];
  const memory = { data: "{}", actors: ["Mara", "Raider 1"], lookup: async () => assert.fail() };
  for (const ending of [
    "Use a reaction? Raider 1 acts next.",
    "You still have a bonus action before Mara acts next.",
    "Mara steps back. You act next.",
  ]) {
    assert.equal(
      await narrate(
        { ...options, messages, memory },
        dm([{ ...text, delta: ending }, complete([])]),
      ),
      ending,
    );
  }
  const ending = "Mara acts next.";
  assert.equal(
    await narrate(
      { ...options, messages: [{ ...action, content: "Pause before Mara acts." }], memory },
      dm([{ ...text, delta: ending }, complete([])]),
    ),
    ending,
  );
});

test("only an explicit final death closes play, including retries of lethal dice", async () => {
  const death = {
    ...call,
    name: "end_campaign",
    arguments: JSON.stringify({
      outcome: "Your third failed save is your last. You die at the gate.",
      epilogue: "The keeper leaves a lantern there every winter.",
      last_player_dead: true,
    }),
  };
  for (const retry of [false, true]) {
    const saved = retry ? [{ ...args, values: [1] }] : [];
    const events: string[] = [];
    let endings = 0;
    const result = await narrate(
      {
        ...options,
        saved,
        onEnding: () => endings++,
        emit: (e) => {
          if (e.type === "text") events.push(e.text);
        },
        saveRolls: async () => assert.fail(),
      },
      inspecting(
        (p) => {
          assert.ok(p.tools.some((t) => t.name === "end_campaign"));
          if (retry)
            assert.deepEqual(
              p.tools.map((t) => t.name),
              ["end_campaign"],
            );
        },
        [complete([death])],
      ),
    );
    assert.equal(endings, 1);
    assert.equal(result, events.join(""));
    assert.match(result, /You die.*\n\n## Epilogue\n\nThe keeper/);
  }
  for (const delta of [
    "Your companion dies. You are still alive.",
    "You are unconscious at 0 HP. Roll a death save.",
    "If you die, the campaign could end.",
  ]) {
    assert.equal(
      await narrate(
        { ...options, onEnding: () => assert.fail() },
        dm([{ ...text, delta }, complete([])]),
      ),
      delta,
    );
  }
  for (const calls of [
    [call, death],
    [{ ...death, arguments: '{"last_player_dead":false,"epilogue":"Over","outcome":"Death"}' }],
    [{ ...death, arguments: "{}" }],
  ]) {
    await assert.rejects(
      narrate(
        { ...options, onEnding: () => assert.fail(), saveRolls: async () => assert.fail() },
        dm([complete(calls)]),
      ),
      /ending/,
    );
  }
});

test("an NPC handoff has a hard stop even if the DM keeps yielding", async () => {
  const handoff = [{ ...text, delta: "The keeper acts next." }, complete([])];
  const reply = await narrate(
    { ...options, memory: { actors: ["Keeper"], data: "{}", lookup: async () => assert.fail() } },
    dm(handoff, handoff, handoff),
  );
  assert.equal(reply.split("\n\n").length, 3);
});

test("an outstanding reaction in a separate paragraph takes precedence over NPC initiative", async () => {
  const delta = "Use a reaction?\n\nRaider 1 acts next.";
  const memory = { data: "{}", actors: ["Raider 1"], lookup: async () => assert.fail() };
  assert.equal(
    await narrate({ ...options, memory }, dm([{ ...text, delta }, complete([])])),
    delta,
  );
});

test("a potion reaching an unconscious hero's lips needs its healing roll before play resumes", async () => {
  const pause =
    "**Round 2** You fall unconscious at 0/12 HP. One failed death save.\n\nThe keeper uncorks the potion and tips it between your lips.";
  const decision = "You wake at 7/12 HP. It is your turn.";
  const memory = { data: "{}", actors: ["Keeper"], lookup: async () => assert.fail() };
  const result = await narrate(
    { ...options, memory },
    dm(
      [{ ...text, delta: pause }, complete([])],
      [complete([call])],
      [{ ...text, delta: decision }, complete([])],
    ),
  );
  assert.equal(result, pause + "\n\n" + decision);
  for (const delta of [
    pause + "\n\n" + decision,
    pause + " Do you spend inspiration?",
    "The keeper falls unconscious at 0/12 HP. You administer a potion.",
  ]) {
    assert.equal(
      await narrate({ ...options, memory }, dm([{ ...text, delta }, complete([])])),
      delta,
    );
  }
});
test("a ninth tool batch gets a closing narration without repeating saved dice", async () => {
  const batches = Array.from({ length: 9 }, (_, i) => [
    complete([{ ...call, call_id: "roll-" + i }]),
  ]);
  const saves: number[] = [];
  const requests: Payload[] = [];
  const delta = "You are stable but unconscious. Combat continues.";
  const result = await narrate(
    {
      ...options,
      saveRolls: async (rolls) => {
        saves.push(rolls.length);
      },
      onEnding: () => assert.fail(),
    },
    inspecting((p) => requests.push(p), ...batches, [{ ...text, delta }, complete([])]),
  );
  assert.equal(result, delta);
  assert.deepEqual(saves, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(
    requests.at(-1)?.tools.map((t) => t.name),
    ["end_campaign"],
  );
  assert.equal(requests.at(-1)?.input.filter((i) => i.output).length, 9);
});
test("a batched roll at the 16-roll boundary keeps the accepted dice and finishes", async () => {
  const calls = Array.from({ length: 17 }, (_, i) => ({ ...call, call_id: "roll-" + i }));
  let count = 0;
  const reqs: Payload[] = [];
  const result = await narrate(
    {
      ...options,
      saveRolls: async (rolls) => {
        count = rolls.length;
      },
    },
    inspecting(
      (p) => reqs.push(p),
      [complete(calls)],
      [{ ...text, delta: "Combat continues." }, complete([])],
    ),
  );
  assert.equal(result, "Combat continues.");
  assert.equal(count, 16);
  assert.ok(!reqs.at(-1)?.tools.some((t) => t.name === "roll_dice"));
  assert.equal(reqs.at(-1)?.input.filter((i) => i.output).length, 17);
});
test("conditional dice access still waits for the player to supply the modifier", async () => {
  for (const delta of [
    "I can't use the dice roller until you give me your attack modifier. What is it?",
    "The dice roller is unavailable without a target.",
  ]) {
    assert.equal(
      await narrate(
        { ...options, messages: [{ ...action, content: "Attack." }] },
        dm([{ ...text, delta }, complete([])]),
      ),
      delta,
    );
  }
});

test("an enemy at zero HP never causes a named player turn to be skipped", async () => {
  const delta = "Raider 1 drops to 0/12 HP. Fern acts next.";
  const memory = {
    data: "{}",
    actors: ["Raider 1"],
    hero: "Fern",
    lookup: async () => assert.fail(),
  };
  assert.equal(
    await narrate({ ...options, memory }, dm([{ ...text, delta }, complete([])])),
    delta,
  );
});
